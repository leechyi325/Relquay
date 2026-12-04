// Token 用量统计：服务器从代理的会话记录整理出逐次调用，这里负责汇总与按单价计算金额。
import { z } from 'zod';

export type StatsProvider = 'claude' | 'codex';
/** input 是未命中缓存的输入；cacheWrite1h 单列，因为 Claude 的 1 小时缓存写入单价更高。五项互不重叠。 */
export type TokenCounts = { input: number; output: number; cacheRead: number; cacheWrite: number; cacheWrite1h: number };
export type UsageRecord = TokenCounts & { id: string; at: number; provider: StatsProvider; model: string };
export const tokenKinds = ['input', 'output', 'cacheRead', 'cacheWrite', 'cacheWrite1h'] as const;
export type TokenKind = typeof tokenKinds[number];

/** 单价按每百万 Token 填写；留空表示尚未定价，不按 0 计，也不做猜测。 */
const price = z.number().finite().nonnegative().max(1_000_000).optional();
export const modelPriceSchema = z.object({ input: price, output: price, cacheRead: price, cacheWrite: price, cacheWrite1h: price });
export const pricingSchema = z.object({ currency: z.enum(['¥', '$']).default('$'), models: z.record(z.string().min(1).max(200), modelPriceSchema).default({}) });
export type ModelPrice = z.infer<typeof modelPriceSchema>;
export type Pricing = z.infer<typeof pricingSchema>;

export type Usage = TokenCounts & { calls: number; cost: number; unpriced: number };
export const statsRanges = ['today', '7d', '30d', 'all'] as const;
export type StatsRange = typeof statsRanges[number];
export type ModelUsage = Usage & { provider: StatsProvider; model: string };
export type PeriodUsage = Usage & { date: string };
export type TokenStats = {
  range: StatsRange; currency: Pricing['currency']; totals: Usage; models: ModelUsage[];
  /** 按天；跨度超过两个月的“全部”按月。today 没有分段。 */
  periods: PeriodUsage[]; unit: 'day' | 'month';
  /** 账本里出现过的全部模型（不受范围限制），用于填写单价。 */
  knownModels: { provider: StatsProvider; model: string }[];
  since?: string; updatedAt: string;
};

export const totalTokens = (counts: TokenCounts) => tokenKinds.reduce((sum, kind) => sum + counts[kind], 0);
/** 缓存命中率：全部输入里由缓存直接读取的部分。 */
export function hitRate(counts: TokenCounts): number | undefined {
  const all = counts.input + counts.cacheRead + counts.cacheWrite + counts.cacheWrite1h;
  return all ? counts.cacheRead / all : undefined;
}
/** 1 小时缓存写入没有单独填价时沿用缓存写入价；其余没填价的 Token 计入 unpriced。 */
export function costOf(counts: TokenCounts, rate: ModelPrice | undefined): { cost: number; unpriced: number } {
  let cost = 0, unpriced = 0;
  for (const kind of tokenKinds) {
    if (!counts[kind]) continue;
    const value = rate?.[kind] ?? (kind === 'cacheWrite1h' ? rate?.cacheWrite : undefined);
    if (value === undefined) unpriced += counts[kind]; else cost += counts[kind] * value / 1_000_000;
  }
  return { cost, unpriced };
}

const empty = (): Usage => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, calls: 0, cost: 0, unpriced: 0 });
function add(target: Usage, record: UsageRecord, money: { cost: number; unpriced: number }) {
  for (const kind of tokenKinds) target[kind] += record[kind];
  target.calls++; target.cost += money.cost; target.unpriced += money.unpriced;
}
/** 按查看者时区取日期。时区偏移都是 15 分钟的整数倍，同一刻钟内的日期相同，可以复用。 */
function dayFormatter(timeZone: string) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }), seen = new Map<number, string>();
  return (at: number) => { const slot = Math.floor(at / 900_000); let day = seen.get(slot); if (!day) { day = format.format(at); seen.set(slot, day); } return day; };
}
const shiftDay = (day: string, offset: number) => new Date(Date.parse(day + 'T00:00:00Z') + offset * 86_400_000).toISOString().slice(0, 10);

export function aggregate(records: Iterable<UsageRecord>, pricing: Pricing, options: { range: StatsRange; timeZone: string; provider?: StatsProvider; now?: number }): TokenStats {
  const now = options.now ?? Date.now(), dayOf = dayFormatter(options.timeZone), today = dayOf(now);
  const first = options.range === 'today' ? today : options.range === '7d' ? shiftDay(today, -6) : options.range === '30d' ? shiftDay(today, -29) : '';
  const totals = empty(), models = new Map<string, ModelUsage>(), days = new Map<string, PeriodUsage>(), known = new Map<string, { provider: StatsProvider; model: string }>();
  let earliest = Infinity;
  for (const record of records) {
    if (options.provider && record.provider !== options.provider) continue;
    const key = record.provider + ':' + record.model;
    if (!known.has(key)) known.set(key, { provider: record.provider, model: record.model });
    earliest = Math.min(earliest, record.at);
    const day = dayOf(record.at);
    if (first && day < first) continue;
    const money = costOf(record, pricing.models[record.model]);
    add(totals, record, money);
    let model = models.get(key); if (!model) { model = { ...empty(), provider: record.provider, model: record.model }; models.set(key, model); }
    add(model, record, money);
    let bucket = days.get(day); if (!bucket) { bucket = { ...empty(), date: day }; days.set(day, bucket); }
    add(bucket, record, money);
  }
  // 没有用量的日子也占一格，趋势图的间距才对应真实时间。
  let periods: PeriodUsage[] = [], unit: 'day' | 'month' = 'day';
  const start = first || [...days.keys()].sort()[0];
  if (options.range !== 'today' && start && days.size) {
    const span: PeriodUsage[] = [];
    for (let day = start; day <= today; day = shiftDay(day, 1)) span.push(days.get(day) ?? { ...empty(), date: day });
    if (span.length <= 62) periods = span;
    else {
      unit = 'month';
      const months = new Map<string, PeriodUsage>();
      for (const day of span) {
        const date = day.date.slice(0, 7); let month = months.get(date); if (!month) { month = { ...empty(), date }; months.set(date, month); }
        for (const field of [...tokenKinds, 'calls', 'cost', 'unpriced'] as const) month[field] += day[field];
      }
      periods = [...months.values()];
    }
  }
  return {
    range: options.range, currency: pricing.currency, totals, periods, unit,
    models: [...models.values()].sort((a, b) => totalTokens(b) - totalTokens(a)),
    knownModels: [...known.values()].sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model)),
    since: Number.isFinite(earliest) ? dayOf(earliest) : undefined, updatedAt: new Date(now).toISOString(),
  };
}
