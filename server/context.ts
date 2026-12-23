import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { HttpError } from './files.ts';
import { transcriptFiles } from './token-ledger.ts';
import { claudeContext, codexContext, modelWindow, withWindow, type ContextBreakdown } from '../shared/context.ts';

export type ContextLoader = (input: { cwd: string; sessionId: string; model?: string }) => Promise<unknown>;
/** 会话接下来要用的模型（没有选过时为空，沿用会话记录里的），以及已知的第三方模型窗口。 */
export type ContextModel = { model?: string; windows?: Record<string, number> };
type Query = (input: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => { getContextUsage(options: { detail: 'summary' }): Promise<unknown>; close(): void };

/**
 * 以只读方式接上已有会话，向 Claude Code 询问上下文组成（相当于 /context）：不发消息、不调用模型、不写会话记录。
 * summary 模式用最近一次回复的用量和本地估算，不额外请求计数接口；停用钩子，查看上下文不应触发任何自动化。
 */
export function sdkContextLoader(sdkEntry: string, executable: () => string | undefined, timeout = 30000): ContextLoader {
  return async ({ cwd, sessionId, model }) => {
    const { query } = await import(sdkEntry) as { query: Query };
    let finish!: () => void; const done = new Promise<void>(resolve => { finish = resolve; });
    async function* prompt() { await done; }
    const claude = executable(), session = query({ prompt: prompt(), options: { cwd, resume: sessionId, persistSession: false, ...(model ? { model } : {}), settingSources: ['user', 'project', 'local'], settings: { disableAllHooks: true }, ...(claude ? { pathToClaudeCodeExecutable: claude } : {}) } });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([session.getContextUsage({ detail: 'summary' }), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('读取上下文超时')), timeout); })]);
    } finally { clearTimeout(timer); finish(); session.close(); }
  };
}

export type WindowLoader = (cwd: string, models: string[]) => Promise<Record<string, number>>;
/** 各模型的真实窗口：在同一个空会话里依次切换模型询问，不发消息、不调用模型。同一型号的窗口还取决于账号与设置，不能按名称推断。 */
export function sdkWindowLoader(sdkEntry: string, executable: () => string | undefined, timeout = 20000): WindowLoader {
  return async (cwd, models) => {
    const { query } = await import(sdkEntry) as { query: (input: Parameters<Query>[0]) => ReturnType<Query> & { setModel(model: string): Promise<void> } };
    let finish!: () => void; const done = new Promise<void>(resolve => { finish = resolve; });
    async function* prompt() { await done; }
    const claude = executable(), session = query({ prompt: prompt(), options: { cwd, persistSession: false, settingSources: ['user'], settings: { disableAllHooks: true }, ...(claude ? { pathToClaudeCodeExecutable: claude } : {}) } });
    const found: Record<string, number> = {}; let timer: NodeJS.Timeout | undefined;
    const ask = async () => { for (const model of models) try { await session.setModel(model); const data = claudeContext(await session.getContextUsage({ detail: 'summary' })); if (data.window) found[model] = data.window; } catch { /* 这个模型不可用，不标窗口 */ } };
    try { await Promise.race([ask(), new Promise<void>(resolve => { timer = setTimeout(resolve, timeout); })]); return { ...found }; }
    finally { clearTimeout(timer); finish(); session.close(); }
  };
}
/** 结果保留十分钟；同时到来的请求共用一次询问。 */
export class ModelWindows {
  private cache?: { key: string; expires: number; data: Promise<Record<string, number>> };
  constructor(private load: WindowLoader) {}
  read(cwd: string, models: string[]): Promise<Record<string, number>> {
    const key = models.join('\n');
    if (this.cache?.key === key && this.cache.expires > Date.now()) return this.cache.data;
    const entry = { key, expires: Date.now() + 600000, data: this.load(cwd, models) }; this.cache = entry;
    entry.data.then(data => { if (!Object.keys(data).length) entry.expires = 0; }, () => { entry.expires = 0; });
    return entry.data;
  }
}

/** 会话记录里写着它运行时的目录；恢复会话要从同一目录发起。 */
async function transcriptDirectory(file: string): Promise<string | undefined> {
  const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.includes('"cwd"')) continue;
      try { const value = JSON.parse(line).cwd; if (typeof value === 'string' && value) return value; } catch { /* 跳过不完整的行 */ }
    }
  } finally { lines.close(); }
  return undefined;
}

/** 会话最近一次回复用的模型；记录可能有几百 MB，只读末尾。 */
export async function lastClaudeModel(file: string): Promise<string | undefined> {
  const handle = await fs.promises.open(file);
  try {
    const { size } = await handle.stat(), length = Math.min(size, 1 << 20), { buffer } = await handle.read(Buffer.alloc(length), 0, length, size - length);
    for (const line of buffer.toString('utf8').split('\n').reverse()) {
      if (!line.includes('"assistant"')) continue;
      try { const entry = JSON.parse(line), model = entry.message?.model; if (entry.type === 'assistant' && !entry.isSidechain && typeof model === 'string' && model && model !== '<synthetic>') return model; } catch { /* 开头被截断的行 */ }
    }
  } finally { await handle.close(); }
  return undefined;
}

export class ClaudeContext {
  private cache = new Map<string, { stamp: string; data: ContextBreakdown }>();
  private pending = new Map<string, Promise<ContextBreakdown>>();
  private windows = new Map<string, { key: string; window?: number }>();
  constructor(private load: ContextLoader) {}
  /** 问过一次就记住这个会话的窗口大小，换模型后重新询问；查过但不知道大小时 window 为空。 */
  window(file: string): { window?: number } | undefined { return this.windows.get(file); }
  private async key(file: string, use: ContextModel) { return JSON.stringify([use.model, await lastClaudeModel(file), use.windows]); }
  /**
   * 总量与窗口。CloudCLI 重启后拿不到真实窗口，会按 160,000 计算（1M 窗口的会话会显示成快满了），
   * 所以窗口以 Claude Code 为准；已经知道窗口时用传入的最新用量，不再启动进程。
   */
  async summary(file: string, fallbackDirectory: string, latest: () => Promise<number | undefined>, use: ContextModel = {}): Promise<{ used?: number; window?: number }> {
    const stat = await fs.promises.stat(file), key = await this.key(file, use), hit = this.cache.get(file), known = this.windows.get(file);
    if (hit?.stamp === `${stat.mtimeMs}:${stat.size}:${key}` || known?.key !== key) { const data = await this.read(file, fallbackDirectory, use); return { used: data.used, window: data.window }; }
    return { used: await latest(), window: known.window };
  }
  /** file 是会话记录；它和所用模型都没有变化时，直接复用上次结果。 */
  async read(file: string, fallbackDirectory: string, use: ContextModel = {}): Promise<ContextBreakdown> {
    const stat = await fs.promises.stat(file), key = await this.key(file, use), stamp = `${stat.mtimeMs}:${stat.size}:${key}`, hit = this.cache.get(file);
    if (hit?.stamp === stamp) return hit.data;
    let work = this.pending.get(file + key);
    if (!work) {
      work = (async () => {
        const recorded = await transcriptDirectory(file), cwd = recorded && fs.existsSync(recorded) ? recorded : fallbackDirectory;
        const found = claudeContext(await this.load({ cwd, sessionId: path.basename(file, '.jsonl'), ...(use.model ? { model: use.model } : {}) }));
        const data = withWindow(found, modelWindow('claude', found.model, found.window, use.windows));
        this.windows.set(file, { key, window: data.window });
        this.cache.set(file, { stamp, data }); if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value!);
        return data;
      })().finally(() => this.pending.delete(file + key));
      this.pending.set(file + key, work);
    }
    try { return await work; } catch { throw new HttpError(502, '暂时无法读取 Claude Code 的上下文明细'); }
  }
}

/** Codex 官方模型目录里的窗口（扣除 Codex 自己的保留比例），用于换了模型、还没有新回复的时候。 */
export async function codexModelWindows(home: string): Promise<Record<string, number>> {
  try {
    const { models } = JSON.parse(await fs.promises.readFile(path.join(home, 'models_cache.json'), 'utf8')) as { models: { slug?: string; context_window?: number; effective_context_window_percent?: number }[] };
    return Object.fromEntries(models.flatMap(item => item.slug && item.context_window ? [[item.slug, Math.floor(item.context_window * (item.effective_context_window_percent ?? 100) / 100)]] : []));
  } catch { return {}; }
}
/** 最近一次回复之后可能换过模型：窗口按将要使用的模型算。 */
export async function codexWindow(data: ContextBreakdown, use: ContextModel, home: string): Promise<ContextBreakdown> {
  const model = use.model ?? data.model, switched = !!use.model && use.model !== data.model;
  const reported = switched ? (await codexModelWindows(home))[use.model!] : data.window;
  return withWindow({ ...data, model }, modelWindow('codex', model, reported, use.windows));
}

/** Codex 线程的记录文件名带线程编号；取其中最后一条 token_count。 */
export async function codexThreadContext(roots: string[], threadId: string): Promise<ContextBreakdown | null> {
  if (!/^[a-zA-Z0-9_-]+$/.test(threadId)) return null;
  const file = (await Promise.all(roots.map(transcriptFiles))).flat().find(name => path.basename(name).includes(threadId));
  if (!file) return null;
  let info: unknown, model: string | undefined, at: string | undefined;
  for await (const line of readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })) {
    if (!line.includes('"token_count"') && !line.includes('"turn_context"')) continue;
    try {
      const entry = JSON.parse(line);
      if (entry.type === 'turn_context') model = entry.payload?.model ?? model;
      else if (entry.payload?.type === 'token_count' && entry.payload.info?.last_token_usage) { info = entry.payload.info; at = entry.timestamp; }
    } catch { /* 跳过写到一半的行 */ }
  }
  return info ? codexContext(info, model, at) : null;
}

/** App 里的会话编号与 Claude 记录文件名不一定相同：先查 CloudCLI 记下的路径，查不到再按编号找文件。 */
export async function claudeTranscript(sessionId: string, lookup: (id: string) => string | undefined | Promise<string | undefined>, projects: string): Promise<string | undefined> {
  if (!/^[a-zA-Z0-9_-]+$/.test(sessionId)) return undefined;
  const known = await lookup(sessionId);
  if (known && fs.existsSync(known)) return known;
  let directories: string[];
  try { directories = await fs.promises.readdir(projects); } catch { return undefined; }
  return directories.map(directory => path.join(projects, directory, sessionId + '.jsonl')).find(candidate => fs.existsSync(candidate));
}
