import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle, RefreshCw } from 'lucide-react';
import { api } from './api';
import { compactTokens, exactTokens, money } from './format';
import { hitRate, totalTokens, type ModelPrice, type Pricing, type StatsProvider, type StatsRange, type TokenKind, type TokenStats as Stats, type Usage } from '../shared/token-stats';

const ranges: [StatsRange, string][] = [['today', '今天'], ['7d', '近 7 天'], ['30d', '近 30 天'], ['all', '全部']];
const providers: ['' | StatsProvider, string][] = [['', '全部代理'], ['claude', 'Claude'], ['codex', 'Codex']];
const writes = (usage: Usage) => usage.cacheWrite + usage.cacheWrite1h;
const metrics = [
  { id: 'total', label: '总 Token', value: (row: Usage) => totalTokens(row) },
  { id: 'cost', label: '金额', value: (row: Usage) => row.cost },
  { id: 'input', label: '输入', value: (row: Usage) => row.input },
  { id: 'output', label: '输出', value: (row: Usage) => row.output },
  { id: 'cacheRead', label: '缓存命中', value: (row: Usage) => row.cacheRead },
] as const;
type MetricId = typeof metrics[number]['id'];

/** 有 Token 没定价时金额只是一部分，必须一并说明。 */
function costText(currency: string, usage: Usage) {
  const all = totalTokens(usage);
  if (all && usage.unpriced >= all) return '未设单价';
  return money(currency, usage.cost) + (usage.unpriced ? '（部分）' : '');
}
function Tabs<T extends string>({ label, options, value, change }: { label: string; options: readonly (readonly [T, string])[]; value: T; change: (value: T) => void }) {
  return <div className="stats-tabs" role="group" aria-label={label}>{options.map(([id, name]) => <button key={id} aria-pressed={id === value} onClick={() => change(id)}>{name}</button>)}</div>;
}

/** 单一系列的柱状图：一次只画一个指标，避免缓存命中的量级把其他数值压没。点按或悬停查看某一格。 */
function Trend({ stats }: { stats: Stats }) {
  const [metric, setMetric] = useState<MetricId>('total'), [active, setActive] = useState<string>();
  const chosen = metrics.find(item => item.id === metric)!, rows = stats.periods, peak = Math.max(0, ...rows.map(chosen.value));
  const show = (value: number) => metric === 'cost' ? money(stats.currency, value) : compactTokens(value);
  const current = rows.find(row => row.date === active) ?? rows.at(-1)!;
  const short = (date: string) => stats.unit === 'month' ? date : date.slice(5).replace('-', '/');
  return <section className="trend" aria-label="用量趋势">
    <div className="trend-title"><h3>{stats.unit === 'month' ? '每月' : '每天'}{chosen.label}</h3><select aria-label="趋势指标" value={metric} onChange={e => setMetric(e.target.value as MetricId)}>{metrics.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></div>
    <p className="trend-readout" aria-live="polite"><span>{current.date}</span><strong>{metric === 'cost' ? costText(stats.currency, current) : compactTokens(chosen.value(current))}</strong></p>
    <div className="trend-plot"><span className="trend-peak">{show(peak)}</span>{rows.map(row => { const value = chosen.value(row); return <button key={row.date} aria-label={`${row.date} ${chosen.label} ${show(value)}`} aria-pressed={row === current} onClick={() => setActive(row.date)} onPointerEnter={() => setActive(row.date)} onFocus={() => setActive(row.date)}><i style={{ height: peak && value ? `max(3px, ${value / peak * 100}%)` : 0 }}/></button>; })}</div>
    <div className="trend-axis"><span>{short(rows[0].date)}</span>{rows.length > 4 && <span>{short(rows[Math.floor(rows.length / 2)].date)}</span>}<span>{short(rows.at(-1)!.date)}</span></div>
    <details className="stats-details"><summary>数据表<ChevronDown size={14}/></summary><table><thead><tr><th>日期</th><th>输入</th><th>缓存命中</th><th>输出</th><th>金额</th></tr></thead><tbody>{[...rows].reverse().map(row => <tr key={row.date}><td>{short(row.date)}</td><td>{compactTokens(row.input)}</td><td>{compactTokens(row.cacheRead)}</td><td>{compactTokens(row.output)}</td><td>{totalTokens(row) ? costText(stats.currency, row) : '—'}</td></tr>)}</tbody></table></details>
  </section>;
}

const priceFields: [TokenKind, string][] = [['input', '输入'], ['output', '输出'], ['cacheRead', '缓存命中'], ['cacheWrite', '缓存写入'], ['cacheWrite1h', '1 小时缓存写入']];
type Draft = Record<string, Partial<Record<TokenKind, string>>>;
function PriceEditor({ models, saved }: { models: Stats['knownModels']; saved: () => void }) {
  const [currency, setCurrency] = useState<Pricing['currency']>('$'), [draft, setDraft] = useState<Draft>(), [stored, setStored] = useState<Pricing['models']>({});
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    void api<Pricing>('/api/usage/prices').then(data => { if (!live) return; setCurrency(data.currency); setStored(data.models); setDraft(Object.fromEntries(Object.entries(data.models).map(([model, price]) => [model, Object.fromEntries(Object.entries(price).map(([key, value]) => [key, String(value)]))]))); }).catch(e => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, []);
  if (!draft) return error ? <div className="error-banner" role="alert">{error}</div> : <p className="quota-unavailable">正在读取…</p>;
  async function save() {
    setError(''); setMessage('');
    const priced: Pricing['models'] = { ...stored };
    for (const [model, fields] of Object.entries(draft!)) {
      const price: ModelPrice = {};
      for (const [kind] of priceFields) {
        const text = fields[kind]?.trim(); if (!text) continue;
        const value = Number(text); if (!Number.isFinite(value) || value < 0) { setError(`${model} 的单价需要是不小于 0 的数字`); return; }
        price[kind] = value;
      }
      if (Object.keys(price).length) priced[model] = price; else delete priced[model];
    }
    setBusy(true);
    try { await api('/api/usage/prices', { method: 'PUT', body: JSON.stringify({ currency, models: priced }) }); setStored(priced); setMessage('单价已保存'); saved(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return <div className="price-editor">
    <label className="price-currency">每百万 Token<select aria-label="金额单位" value={currency} onChange={e => setCurrency(e.target.value as Pricing['currency'])}><option value="$">美元 $</option><option value="¥">人民币 ¥</option></select></label>
    {models.map(({ provider, model }) => <fieldset key={provider + model} data-model={model}><legend>{model}</legend>{priceFields.filter(([kind]) => provider === 'claude' || kind !== 'cacheWrite1h').map(([kind, label]) => <label key={kind}><span>{label}</span><input aria-label={`${model} ${label}单价`} inputMode="decimal" placeholder={kind === 'cacheWrite1h' ? '同缓存写入' : '未设'} value={draft[model]?.[kind] ?? ''} onChange={e => { const value = e.target.value; setMessage(''); setDraft(current => ({ ...current, [model]: { ...current?.[model], [kind]: value } })); }}/></label>)}</fieldset>)}
    {!models.length && <p className="quota-unavailable">还没有用量记录</p>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    <button className="primary full" disabled={busy || !models.length} onClick={() => void save()}>{busy ? '正在保存…' : '保存单价'}</button>{message && <p className="price-saved" role="status">{message}</p>}
  </div>;
}

export function TokenStats() {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [range, setRange] = useState<StatsRange>('7d'), [provider, setProvider] = useState<'' | StatsProvider>('');
  const [stats, setStats] = useState<Stats>(), [error, setError] = useState(''), [busy, setBusy] = useState(true), [version, setVersion] = useState(0), [pricing, setPricing] = useState(false);
  const reload = useCallback(() => setVersion(value => value + 1), []), panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    let live = true; setBusy(true); setError('');
    const query = new URLSearchParams({ range, timeZone, ...(provider ? { provider } : {}) });
    void api<Stats>('/api/usage/stats?' + query).then(data => { if (live) setStats(data); }).catch(e => { if (live) setError(e instanceof Error ? e.message : String(e)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [range, provider, timeZone, version]);
  const totals = stats?.totals, rate = totals ? hitRate(totals) : undefined;
  const used = new Set(stats?.knownModels.map(item => item.provider));
  // 点金额处直接去填价：要做这个选择的人，手指本来就在金额上。
  const editPrice = (model?: string) => { setPricing(true); requestAnimationFrame(() => requestAnimationFrame(() => { const target = model ? panel.current?.querySelector<HTMLElement>(`fieldset[data-model="${CSS.escape(model)}"]`) : panel.current; target?.scrollIntoView({ block: 'nearest' }); })); };
  return <section className="token-stats" aria-label="Token 用量统计">
    <div className="segmented" role="group" aria-label="统计时间范围">{ranges.map(([id, name]) => <button key={id} aria-pressed={id === range} onClick={() => setRange(id)}>{name}</button>)}</div>
    {used.size > 1 && <Tabs label="统计代理范围" options={providers} value={provider} change={setProvider}/>}
    {error && <div className="error-banner" role="alert">{error}<button onClick={reload}>重试</button></div>}
    {!stats && busy && <div className="empty"><LoaderCircle className="spin"/><p>正在整理记录…</p></div>}
    {stats && totals && <>
      <div className="stats-hero"><strong>{compactTokens(totalTokens(totals))}</strong><span>Token · {exactTokens(totals.calls)} 次调用</span><button className="icon-button" aria-label="刷新统计" disabled={busy} onClick={reload}><RefreshCw size={18} className={busy ? 'spin' : ''}/></button><button className="stats-cost" aria-label={'金额 ' + costText(stats.currency, totals) + '，设置单价'} onClick={() => editPrice()}><b>{costText(stats.currency, totals)}</b><ChevronRight size={16}/></button></div>
      <dl className="stats-tiles">
        <div><dt>输入</dt><dd title={exactTokens(totals.input)}>{compactTokens(totals.input)}</dd></div>
        <div><dt>输出</dt><dd title={exactTokens(totals.output)}>{compactTokens(totals.output)}</dd></div>
        <div><dt>缓存命中</dt><dd title={exactTokens(totals.cacheRead)}>{compactTokens(totals.cacheRead)}</dd></div>
        <div><dt>缓存写入</dt><dd title={exactTokens(writes(totals))}>{compactTokens(writes(totals))}</dd></div>
        <div><dt>命中率</dt><dd>{rate === undefined ? '—' : (rate * 100).toFixed(1) + '%'}</dd></div>
      </dl>
      {stats.periods.length > 1 && <Trend stats={stats}/>}
      {stats.models.length > 0 && <section className="model-usage" aria-label="按模型统计"><h3>按模型</h3><div className="group">{stats.models.map(row => <button className="row" key={row.provider + row.model} onClick={() => editPrice(row.model)}><span><strong>{row.model}</strong><small>入 {compactTokens(row.input)} · 出 {compactTokens(row.output)} · 命中 {compactTokens(row.cacheRead)}</small></span><b>{costText(stats.currency, row)}</b></button>)}</div></section>}
      {!totals.calls && <p className="quota-unavailable">这段时间没有用量</p>}
      <details ref={panel} className="stats-details price-panel" open={pricing} onToggle={e => setPricing(e.currentTarget.open)}><summary>设定单价<ChevronDown size={14}/></summary>{pricing && <PriceEditor models={stats.knownModels} saved={reload}/>}</details>
    </>}
  </section>;
}
