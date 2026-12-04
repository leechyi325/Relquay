import { quotaReset } from '../shared/time';
import { useEffect, useState } from 'react';
import { TokenStats } from './TokenStats';
import { BarChart3, Check, ChevronDown, LoaderCircle, RefreshCw, Search, X } from 'lucide-react';
import { api } from './api';
import { Sheet } from './Files';
import type { AccountUsage, TokenSnapshot, TranscriptTotals, SessionUsage, SessionUsagePage } from '../shared/usage';
export const tokenNumber = (value?: number) => value === undefined ? '—' : Intl.NumberFormat('zh-CN').format(value);
const providerNames = { claude: 'Claude Code', codex: 'Codex' };
function windowName(minutes?: number) { return minutes === undefined ? '额度窗口' : minutes < 60 ? `${minutes} 分钟` : minutes < 1440 ? `${minutes / 60} 小时` : `${minutes / 1440} 天`; }
export function UsagePanel({ close, sessionId, provider }: { close: () => void; sessionId?: string; provider?: 'claude' | 'codex' }) {
  const [now, setNow] = useState(Date.now()), [tab, setTab] = useState<'quota' | 'stats'>('quota');
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  const [accounts, setAccounts] = useState<AccountUsage[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState(''), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let live = true; setBusy(true); setError('');
    void api<{ accounts: AccountUsage[] }>('/api/usage/accounts').then(data => { if (live) setAccounts(data.accounts); }).catch(e => { if (live) setError(String(e)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [sessionId, refresh]);
  const tabs = <div className="segmented usage-tabs" role="tablist" aria-label="用量内容">{([['quota', '额度'], ['stats', '用量与金额']] as const).map(([id, name]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{name}</button>)}</div>;
  if (tab === 'stats') return <Sheet title="额度与 Token" close={close}>{tabs}<TokenStats/></Sheet>;
  return <Sheet title="额度与 Token" close={close}>{tabs}
    {sessionId && <CurrentSessionUsage id={sessionId} refresh={refresh}/>}
    {busy && !accounts.length && <div className="empty"><LoaderCircle className="spin"/></div>}{error && <div className="error-banner" role="alert">{error}</div>}
    {accounts.filter(account => !provider || account.provider === provider).map((account, index) => <section className="quota-card" key={account.provider}><div className="quota-title"><span className={'agent-mark ' + account.provider} aria-hidden="true">{account.provider === 'claude' ? '✳' : '⌘'}</span><h3>{providerNames[account.provider]}</h3>{account.status === 'unavailable' && <span className="quota-state unavailable">暂不可用</span>}{index === 0 && <button className="icon-button" aria-label="刷新用量" disabled={busy} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={18} className={busy ? 'spin' : ''}/></button>}</div>{account.windows.length ? account.windows.map(window => <div className="quota-window" key={window.id}><div><strong>{window.durationMinutes ? windowName(window.durationMinutes) : window.name}</strong><b>{Math.max(0, 100 - window.usedPercent).toFixed(0)}%</b></div><progress max={100} value={Math.max(0, 100 - window.usedPercent)} className={window.usedPercent >= 90 ? 'low-quota' : ''} aria-label={window.name + ' 剩余额度'}/>{window.resetsAt && <footer><span className="reset-times"><strong>{quotaReset(window.resetsAt, now, timeZone).remaining}</strong><small>{quotaReset(window.resetsAt, now, timeZone).absolute}</small></span></footer>}</div>) : <p className="quota-unavailable">{account.reason ?? '没有额度数据'}</p>}{account.credits && <p className="quota-credits"><span>额外额度</span><b>{account.credits.unlimited ? '不限量' : account.credits.balance ?? (account.credits.hasCredits ? '可用' : '无')}</b></p>}{(account.lifetimeTokens !== undefined || !!account.daily?.length) && <details className="account-token-details"><summary aria-label={providerNames[account.provider] + ' Token 统计'}><span>账号 Token</span><ChevronDown size={15}/></summary><div>{account.lifetimeTokens !== undefined && <div className="account-token-total"><span>累计</span><strong>{tokenNumber(account.lifetimeTokens)}</strong></div>}{account.daily?.length ? <div className="daily-usage">{account.daily.slice(-7).map(day => <div key={day.date}><span>{day.date}</span><strong>{tokenNumber(day.tokens)}</strong></div>)}</div> : null}</div></details>}</section>)}
    {(!provider || provider === 'claude') && <QuotaRefreshCard refresh={refresh}/>}
    <SessionUsageDisclosure current={sessionId ? undefined : sessionId} refresh={refresh} other={!!sessionId}/>
  </Sheet>;
}
function TokenDetails({ snapshot, cumulative }: { snapshot: TokenSnapshot | null; cumulative?: TranscriptTotals | null }) {
  const context = snapshot?.scope === 'context';
  const percent = context && snapshot.contextTokens !== undefined && snapshot.contextWindow ? Math.min(100, snapshot.contextTokens / snapshot.contextWindow * 100) : undefined;
  const rows = cumulative ? [['输入', cumulative.inputTokens], ['输出', cumulative.outputTokens], ['缓存读取', cumulative.cacheReadTokens], ['缓存写入', cumulative.cacheWriteTokens], ['调用次数', cumulative.calls]] as const
    : [['输入', snapshot?.inputTokens], ['输出', snapshot?.outputTokens], ['缓存命中', snapshot?.cachedInputTokens], ['缓存写入', snapshot?.cacheWriteTokens], ['思考', snapshot?.reasoningTokens]] as const;
  return <><div className="token-total"><span>{cumulative || !context ? '累计 Token' : '上下文占用'}</span><strong>{tokenNumber(cumulative ? cumulative.inputTokens + cumulative.cacheReadTokens + cumulative.cacheWriteTokens + cumulative.outputTokens : context ? snapshot?.contextTokens : snapshot?.totalTokens)}</strong>{percent !== undefined && <small>上下文 {percent.toFixed(1)}%</small>}</div><div className="token-breakdown">{rows.map(([label, value]) => <div key={label}><span>{label}</span><strong>{tokenNumber(value)}</strong></div>)}</div></>;
}
type QuotaRefreshView = { settings: { enabled: boolean; times: string[]; afterReset: boolean; message: string }; lastRunAt?: string; lastOk?: boolean; lastMessage?: string; nextAt?: string };
const clock = (value?: string) => value ? new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
function QuotaRefreshCard({ refresh }: { refresh: number }) {
  const [state, setState] = useState<QuotaRefreshView>(), [time, setTime] = useState('06:00'), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { let live = true; void api<QuotaRefreshView>('/api/usage/refresh').then(data => { if (live) setState(data); }).catch(e => { if (live) setError(String(e)); }); return () => { live = false; }; }, [refresh]);
  async function run(task: () => Promise<QuotaRefreshView>) { setBusy(true); setError(''); try { setState(await task()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); } }
  const save = (patch: Partial<QuotaRefreshView['settings']>) => state && run(() => api<QuotaRefreshView>('/api/usage/refresh', { method: 'PUT', body: JSON.stringify({ ...state.settings, ...patch }) }));
  if (!state) return error ? <div className="error-banner" role="alert">{error}</div> : null;
  const { settings } = state;
  return <section className="quota-card quota-refresh" aria-label="定时刷新额度"><div className="quota-title"><h3>定时发送「{settings.message}」</h3><button className="switch-button" role="switch" aria-label="定时刷新额度" aria-checked={settings.enabled} disabled={busy} onClick={() => void save({ enabled: !settings.enabled })}><i className="switch" aria-hidden="true"/></button></div>
    {settings.enabled && <>
      <div className="refresh-times">{settings.times.map(value => <button key={value} disabled={busy} aria-label={'删除 ' + value} onClick={() => void save({ times: settings.times.filter(item => item !== value) })}>{value}<X size={14}/></button>)}<input type="time" aria-label="新增发送时间" value={time} onChange={e => setTime(e.target.value)}/><button disabled={busy || !time || settings.times.includes(time) || settings.times.length >= 8} onClick={() => void save({ times: [...settings.times, time].sort() })}>添加</button></div>
      <label className="check-row"><span>5 小时窗口结束后立即发送</span><input type="checkbox" checked={settings.afterReset} disabled={busy} onChange={e => void save({ afterReset: e.target.checked })}/></label>
      <p className="refresh-status">下次 {clock(state.nextAt)} · 上次 {clock(state.lastRunAt)}{state.lastOk === false && state.lastMessage ? ' · ' + state.lastMessage : ''}</p>
      <button className="secondary full" disabled={busy} onClick={() => void run(() => api<QuotaRefreshView>('/api/usage/refresh/run', { method: 'POST', body: '{}' }))}>{busy ? '处理中…' : '立即发送一次'}</button>
    </>}
    {error && <div className="error-banner" role="alert">{error}</div>}</section>;
}
function CurrentSessionUsage({ id, refresh }: { id: string; refresh: number }) {
  const [snapshot, setSnapshot] = useState<TokenSnapshot | null>(null), [cumulative, setCumulative] = useState<TranscriptTotals | null>(null), [reason, setReason] = useState(''), [reading, setReading] = useState(true);
  useEffect(() => {
    let live = true; setReading(true); setReason('');
    void api<{ snapshot: TokenSnapshot | null; cumulative?: TranscriptTotals | null; reason?: string }>('/api/usage/sessions/' + encodeURIComponent(id)).then(data => { if (live) { setSnapshot(data.snapshot); setCumulative(data.cumulative ?? null); setReason(data.reason ?? ''); } }).catch(e => { if (live) setReason(String(e)); }).finally(() => { if (live) setReading(false); });
    return () => { live = false; };
  }, [id, refresh]);
  return <section className="quota-card selected-session-usage" aria-label="本会话统计"><h3>本会话</h3>{reading ? <p className="quota-unavailable">正在读取…</p> : snapshot || cumulative ? <TokenDetails snapshot={snapshot} cumulative={cumulative}/> : <p className="quota-unavailable">{reason || '尚未报告会话用量'}</p>}</section>;
}
function SessionUsageDisclosure({ current, refresh, other }: { current?: string; refresh: number; other?: boolean }) {
  const [open, setOpen] = useState(false);
  return <details className="session-usage-disclosure" onToggle={event => setOpen(event.currentTarget.open)}><summary><BarChart3 size={19}/><span>{other ? '查看其他会话' : '按会话查看'}</span><ChevronDown size={16}/></summary>{open && <SessionUsageBrowser current={current} refresh={refresh}/>}</details>;
}
function SessionUsageBrowser({ current, refresh }: { current?: string; refresh: number }) {
  const [rows, setRows] = useState<SessionUsage[]>([]), [total, setTotal] = useState(0), [more, setMore] = useState(false), [offset, setOffset] = useState(0), [provider, setProvider] = useState(''), [search, setSearch] = useState(''), [term, setTerm] = useState('');
  const [selected, setSelected] = useState(current), [snapshot, setSnapshot] = useState<TokenSnapshot | null>(null), [cumulative, setCumulative] = useState<TranscriptTotals | null>(null), [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [warning, setWarning] = useState(''), [reading, setReading] = useState(false);
  useEffect(() => { if (search === term) return; const timer = setTimeout(() => { setSelected(undefined); setTerm(search); setOffset(0); }, 250); return () => clearTimeout(timer); }, [search, term]);
  useEffect(() => {
    let live = true; setBusy(true); setError(''); if (!offset) setRows([]);
    const query = new URLSearchParams({ offset: String(offset), limit: '50', search: term, ...(provider ? { provider } : {}) });
    void api<SessionUsagePage>('/api/usage/sessions?' + query).then(data => { if (live) { setRows(previous => offset ? [...previous, ...data.items] : data.items); setTotal(data.total); setMore(data.hasMore); setWarning(data.warning ?? ''); setSelected(previous => previous ?? data.items[0]?.sessionId); } }).catch(e => { if (live) setError(String(e)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [offset, provider, term, refresh]);
  useEffect(() => {
    if (!selected) return; let live = true; setReading(true); setSnapshot(null); setCumulative(null); setReason('');
    void api<{ snapshot: TokenSnapshot | null; cumulative?: TranscriptTotals | null; reason?: string }>('/api/usage/sessions/' + encodeURIComponent(selected)).then(data => { if (live) { setSnapshot(data.snapshot); setCumulative(data.cumulative ?? null); setReason(data.reason ?? ''); } }).catch(e => { if (live) setReason(String(e)); }).finally(() => { if (live) setReading(false); });
    return () => { live = false; };
  }, [selected, refresh]);
  return <div className="session-usage-browser"><div className="usage-provider-tabs" role="group" aria-label="统计代理筛选">{[['', '全部'], ['claude', 'Claude'], ['codex', 'Codex']].map(([id, label]) => <button key={id} aria-pressed={id === provider} className={id === provider ? 'selected' : ''} onClick={() => { if (id !== provider) { setSelected(undefined); setProvider(id); setOffset(0); } }}>{label}</button>)}</div><label className="usage-search"><Search size={16}/><input aria-label="搜索会话统计" placeholder="会话名称、项目或编号" value={search} onChange={e => setSearch(e.target.value)}/></label>{warning && <p className="inline-note">{warning}</p>}{error && <div className="error-banner" role="alert">{error}</div>}<div className="usage-session-list" role="group" aria-label="选择统计会话">{rows.map(row => <button key={row.provider + ':' + row.sessionId} disabled={busy} aria-pressed={selected === row.sessionId} className={selected === row.sessionId ? 'selected' : ''} onClick={() => setSelected(row.sessionId)}><span><strong>{row.title}</strong><small>{providerNames[row.provider]} · {row.projectName}</small></span><span className="usage-session-number">{row.cumulativeTokens !== undefined ? tokenNumber(row.cumulativeTokens) : row.snapshot ? tokenNumber(row.snapshot.scope === 'thread' ? row.snapshot.totalTokens : row.snapshot.contextTokens) : '—'}<small>{row.cumulativeTokens !== undefined || row.snapshot?.scope === 'thread' ? '会话累计' : row.snapshot ? '上下文占用' : '尚未报告'}</small></span>{selected === row.sessionId && <Check size={14}/>}</button>)}</div>{!busy && !rows.length && <p className="quota-unavailable">没有符合条件的会话</p>}<div className="usage-list-footer"><span>{busy ? '正在读取…' : `${total} 个会话`}</span>{more && <button disabled={busy} onClick={() => setOffset(rows.length)}>加载更多</button>}</div>{selected && <section className="selected-session-usage" aria-label="所选会话统计"><h3>{rows.find(row => row.sessionId === selected)?.title ?? '当前会话'}</h3>{reading ? <p className="quota-unavailable">正在读取…</p> : snapshot || cumulative ? <TokenDetails snapshot={snapshot} cumulative={cumulative}/> : <p className="quota-unavailable">{reason || '尚未报告会话用量'}</p>}</section>}</div>;
}
