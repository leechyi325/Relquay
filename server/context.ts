import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { HttpError } from './files.ts';
import { transcriptFiles } from './token-ledger.ts';
import { claudeContext, codexContext, type ContextBreakdown } from '../shared/context.ts';

export type ContextLoader = (input: { cwd: string; sessionId: string }) => Promise<unknown>;
type Query = (input: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => { getContextUsage(options: { detail: 'summary' }): Promise<unknown>; close(): void };

/**
 * 以只读方式接上已有会话，向 Claude Code 询问上下文组成（相当于 /context）：不发消息、不调用模型、不写会话记录。
 * summary 模式用最近一次回复的用量和本地估算，不额外请求计数接口；停用钩子，查看上下文不应触发任何自动化。
 */
export function sdkContextLoader(sdkEntry: string, executable: () => string | undefined, timeout = 30000): ContextLoader {
  return async ({ cwd, sessionId }) => {
    const { query } = await import(sdkEntry) as { query: Query };
    let finish!: () => void; const done = new Promise<void>(resolve => { finish = resolve; });
    async function* prompt() { await done; }
    const claude = executable(), session = query({ prompt: prompt(), options: { cwd, resume: sessionId, persistSession: false, settingSources: ['user', 'project', 'local'], settings: { disableAllHooks: true }, ...(claude ? { pathToClaudeCodeExecutable: claude } : {}) } });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([session.getContextUsage({ detail: 'summary' }), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('读取上下文超时')), timeout); })]);
    } finally { clearTimeout(timer); finish(); session.close(); }
  };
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

export class ClaudeContext {
  private cache = new Map<string, { stamp: string; data: ContextBreakdown }>();
  private pending = new Map<string, Promise<ContextBreakdown>>();
  private windows = new Map<string, number>();
  constructor(private load: ContextLoader) {}
  /** 问过一次就记住这个会话的窗口大小。 */
  window(file: string) { return this.windows.get(file); }
  /**
   * 总量与窗口。CloudCLI 重启后拿不到真实窗口，会按 160,000 计算（1M 窗口的会话会显示成快满了），
   * 所以窗口以 Claude Code 为准；已经知道窗口时用传入的最新用量，不再启动进程。
   */
  async summary(file: string, fallbackDirectory: string, latest: () => Promise<number | undefined>): Promise<{ used?: number; window?: number }> {
    const stat = await fs.promises.stat(file), hit = this.cache.get(file), window = this.windows.get(file);
    if (hit?.stamp === `${stat.mtimeMs}:${stat.size}` || window === undefined) { const data = await this.read(file, fallbackDirectory); return { used: data.used, window: data.window }; }
    return { used: await latest(), window };
  }
  /** file 是会话记录；它没有变化时上下文也不会变，直接复用上次结果。 */
  async read(file: string, fallbackDirectory: string): Promise<ContextBreakdown> {
    const stat = await fs.promises.stat(file), stamp = `${stat.mtimeMs}:${stat.size}`, hit = this.cache.get(file);
    if (hit?.stamp === stamp) return hit.data;
    let work = this.pending.get(file);
    if (!work) {
      work = (async () => {
        const recorded = await transcriptDirectory(file), cwd = recorded && fs.existsSync(recorded) ? recorded : fallbackDirectory;
        const data = claudeContext(await this.load({ cwd, sessionId: path.basename(file, '.jsonl') }));
        if (data.window) this.windows.set(file, data.window);
        this.cache.set(file, { stamp, data }); if (this.cache.size > 50) this.cache.delete(this.cache.keys().next().value!);
        return data;
      })().finally(() => this.pending.delete(file));
      this.pending.set(file, work);
    }
    try { return await work; } catch { throw new HttpError(502, '暂时无法读取 Claude Code 的上下文明细'); }
  }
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
