import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { z } from 'zod';
import { pricingSchema, tokenKinds, type Pricing, type StatsProvider, type UsageRecord } from '../shared/token-stats.ts';

export const claudeHome = () => process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), '.claude');
export const codexHome = () => process.env.CODEX_HOME ?? path.join(os.homedir(), '.codex');
const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const object = (value: unknown) => (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;

export async function transcriptFiles(directory: string): Promise<string[]> {
  let entries: fs.Dirent[];
  try { entries = await fs.promises.readdir(directory, { withFileTypes: true }); } catch { return []; }
  const out: string[] = [];
  for (const entry of entries) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) out.push(...await transcriptFiles(full)); else if (entry.isFile() && entry.name.endsWith('.jsonl')) out.push(full);
  }
  return out;
}
/** 逐行读取，只解析可能相关的行：会话记录动辄几十 MB，不能整个读进内存。 */
async function eachEntry(file: string, markers: string[], visit: (entry: Record<string, unknown>) => void) {
  const lines = readline.createInterface({ input: fs.createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!markers.some(marker => line.includes(marker))) continue;
    try { visit(object(JSON.parse(line))); } catch { /* 跳过写到一半的行 */ }
  }
}
/** 同一个 message.id 会分多行流式写入，只取最后一行；子代理的记录在 subagents/ 下，同样计入。 */
export async function claudeRecords(file: string): Promise<UsageRecord[]> {
  const records = new Map<string, UsageRecord>();
  await eachEntry(file, ['"usage"'], entry => {
    const message = object(entry.message), usage = object(message.usage), model = String(message.model ?? ''), at = Date.parse(String(entry.timestamp));
    if (entry.type !== 'assistant' || !message.usage || !model || model === '<synthetic>' || !Number.isFinite(at)) return;
    const write = number(usage.cache_creation_input_tokens), hour = Math.min(write, number(object(usage.cache_creation).ephemeral_1h_input_tokens));
    const id = 'c:' + String(message.id ?? entry.uuid);
    records.set(id, { id, at, provider: 'claude', model, input: number(usage.input_tokens), output: number(usage.output_tokens), cacheRead: number(usage.cache_read_input_tokens), cacheWrite: write - hour, cacheWrite1h: hour });
  });
  return [...records.values()];
}
/** Codex 的输入包含缓存部分，这里拆开；思考 Token 已含在输出里。 */
function codexRecord(id: string, at: number, model: string, value: unknown): UsageRecord {
  const usage = object(value), cached = number(usage.cached_input_tokens), write = number(usage.cache_write_input_tokens);
  return { id, at, provider: 'codex', model, input: Math.max(0, number(usage.input_tokens) - cached - write), output: number(usage.output_tokens), cacheRead: cached, cacheWrite: write, cacheWrite1h: 0 };
}
/**
 * 新版 Codex 每次模型响应写一条带 response_id 的 token_usage_record；
 * 更早的记录只有 token_count，用累计值的增量还原（同一累计值重复出现时只算一次）。
 */
export async function codexRecords(file: string): Promise<UsageRecord[]> {
  const records = new Map<string, UsageRecord>(), legacy: UsageRecord[] = [];
  let model = '未知模型', previous: Record<string, unknown> = {}, firstRecord = Infinity;
  await eachEntry(file, ['"turn_context"', '"token_usage_record"', '"token_count"'], entry => {
    const payload = object(entry.payload), at = Date.parse(String(entry.timestamp));
    if (entry.type === 'turn_context') { if (typeof payload.model === 'string' && payload.model) model = payload.model; return; }
    if (!Number.isFinite(at)) return;
    if (entry.type === 'token_usage_record' && payload.usage) {
      const id = 'x:' + String(payload.response_id ?? path.basename(file) + ':' + at);
      records.set(id, codexRecord(id, at, model, payload.usage)); firstRecord = Math.min(firstRecord, at); return;
    }
    const info = object(payload.info), total = object(info.total_token_usage);
    if (entry.type !== 'event_msg' || payload.type !== 'token_count' || !info.total_token_usage || total.total_tokens === previous.total_tokens) return;
    const reset = number(total.total_tokens) < number(previous.total_tokens);
    const delta = reset ? object(info.last_token_usage) : Object.fromEntries(['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens', 'output_tokens'].map(key => [key, number(total[key]) - number(previous[key])]));
    previous = total;
    legacy.push(codexRecord('x:' + path.basename(file) + ':' + number(total.total_tokens), at, model, delta));
  });
  return [...legacy.filter(record => record.at < firstRecord - 1000), ...records.values()];
}

type Row = [string, number, StatsProvider, string, number, number, number, number, number];
const toRow = (record: UsageRecord): Row => [record.id, record.at, record.provider, record.model, record.input, record.output, record.cacheRead, record.cacheWrite, record.cacheWrite1h];
const rowSchema = z.tuple([z.string(), z.number(), z.enum(['claude', 'codex']), z.string(), z.number(), z.number(), z.number(), z.number(), z.number()]);
const fromRow = ([id, at, provider, model, input, output, cacheRead, cacheWrite, cacheWrite1h]: Row): UsageRecord => ({ id, at, provider, model, input, output, cacheRead, cacheWrite, cacheWrite1h });

/**
 * 把会话记录里的逐次用量存一份到状态目录。Claude Code 会定期清理旧会话记录，删除会话也会删掉记录，
 * 只有留下账本，“全部”用量才不会越用越少。账本只含时间、模型和数字，不含对话内容。
 */
export class TokenLedger {
  private records = new Map<string, UsageRecord>();
  private stamps = new Map<string, string>();
  private loading?: Promise<void>; private scanning?: Promise<void>; private timer?: NodeJS.Timeout;
  private ledgerFile: string; private stampFile: string; private priceFile: string;
  constructor(directory: string, private claude = path.join(claudeHome(), 'projects'), private codex = [path.join(codexHome(), 'sessions'), path.join(codexHome(), 'archived_sessions')]) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.ledgerFile = path.join(directory, 'token-ledger.jsonl'); this.stampFile = path.join(directory, 'token-ledger-files.json'); this.priceFile = path.join(directory, 'token-prices.json');
  }
  pricing(): Pricing {
    try { return pricingSchema.parse(JSON.parse(fs.readFileSync(this.priceFile, 'utf8'))); } catch { return pricingSchema.parse({}); }
  }
  setPricing(value: Pricing) {
    fs.writeFileSync(this.priceFile + '.tmp', JSON.stringify(value), { mode: 0o600 }); fs.renameSync(this.priceFile + '.tmp', this.priceFile);
  }
  /** 定期收账：赶在代理清理旧记录之前。 */
  start(interval = 3_600_000) {
    if (this.timer) return;
    void this.refresh().catch(() => {});
    this.timer = setInterval(() => { void this.refresh().catch(() => {}); }, interval); this.timer.unref();
  }
  stop() { clearInterval(this.timer); this.timer = undefined; }
  all() { return this.records.values(); }
  /** 只重读发生过变化的记录文件；同时到达的请求共用一次扫描。 */
  refresh(): Promise<void> {
    return this.scanning ??= this.scan().finally(() => { this.scanning = undefined; });
  }
  private async load() {
    let text = '';
    try { text = await fs.promises.readFile(this.ledgerFile, 'utf8'); } catch { return; }
    let lines = 0;
    for (const line of text.split('\n')) {
      if (!line) continue;
      lines++;
      try { const record = fromRow(rowSchema.parse(JSON.parse(line))); this.records.set(record.id, record); } catch { /* 跳过损坏的行 */ }
    }
    try { for (const [file, stamp] of Object.entries(JSON.parse(await fs.promises.readFile(this.stampFile, 'utf8')))) this.stamps.set(file, String(stamp)); } catch { /* 缺失时重新扫描即可 */ }
    // 追加写会留下同一调用的旧版本，积累多了就重写一遍。
    if (lines > this.records.size * 1.5 + 100) await this.rewrite();
  }
  private async rewrite() {
    await fs.promises.writeFile(this.ledgerFile + '.tmp', [...this.records.values()].map(record => JSON.stringify(toRow(record)) + '\n').join(''), { mode: 0o600 });
    await fs.promises.rename(this.ledgerFile + '.tmp', this.ledgerFile);
  }
  private async scan() {
    await (this.loading ??= this.load());
    const sources = [
      { read: claudeRecords, files: await transcriptFiles(this.claude) },
      { read: codexRecords, files: (await Promise.all(this.codex.map(transcriptFiles))).flat() },
    ];
    const changed: string[] = [], stamps: [string, string][] = [];
    for (const { read, files } of sources) for (const file of files) {
      try {
        const stat = await fs.promises.stat(file), stamp = `${stat.mtimeMs}:${stat.size}`;
        if (this.stamps.get(file) === stamp) continue;
        for (const record of await read(file)) {
          const old = this.records.get(record.id);
          if (old && tokenKinds.every(kind => old[kind] === record[kind])) continue;
          this.records.set(record.id, record); changed.push(JSON.stringify(toRow(record)) + '\n');
        }
        stamps.push([file, stamp]);
      } catch { /* 扫描途中被清理或无权读取的文件留到下次 */ }
    }
    if (!stamps.length) return;
    // 先写账本再记文件戳：中途中断时下次会重读，不会漏账。
    if (changed.length) await fs.promises.appendFile(this.ledgerFile, changed.join(''), { mode: 0o600 });
    for (const [file, stamp] of stamps) this.stamps.set(file, stamp);
    await fs.promises.writeFile(this.stampFile, JSON.stringify(Object.fromEntries(this.stamps)), { mode: 0o600 });
  }
}
