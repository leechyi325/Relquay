import { quotaReset } from '../shared/time';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { TokenStats } from './TokenStats';
import { BarChart3, Check, ChevronDown, Clock3, LoaderCircle, RefreshCw, Search } from 'lucide-react';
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
    const accounts = api<{ accounts: AccountUsage[] }>('/api/usage/accounts').then(data => { if (live) setAccounts(data.accounts); });
    const usage = Promise.resolve();
    void Promise.allSettled([accounts, usage]).then(results => { if (live) { const failure = results.find(result => result.status === 'rejected'); setError(failure?.status === 'rejected' ? String(failure.reason) : ''); setBusy(false); } });
    return () => { live = false; };
  }, [sessionId, refresh]);
  const tabs = <div className="usage-tabs" role="tablist" aria-label="用量内容">{([['quota', '额度与会话'], ['stats', '用量与金额']] as const).map(([id, name]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{name}</button>)}</div>;
  if (tab === 'stats') return <Sheet title="额度与 Token" close={close}>{tabs}<TokenStats/></Sheet>;
  return <Sheet title="额度与 Token" close={close}>{tabs}<div className="usage-heading"><p>当前服务器上的账号 · 实际返回数据</p><button className="icon-button" aria-label="刷新用量" disabled={busy} onClick={() => setRefresh(value => value + 1)}><RefreshCw size={18} className={busy ? 'spin' : ''}/></button></div>{busy && !accounts.length && <div className="empty"><LoaderCircle className="spin"/><p>正在读取账号额度…</p></div>}{error && <div className="error-banner" role="alert">{error}</div>}
    {accounts.filter(account => !provider || account.provider === provider).map(account => <section className="quota-card" key={account.provider}><div className="quota-title"><span className={'quota-symbol ' + account.provider}>{account.provider === 'claude' ? '✳' : '⌘'}</span><div><h3>{providerNames[account.provider]}</h3><small>{new Date(account.updatedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })} 更新</small></div><span className={'quota-state ' + account.status}>{account.status === 'unavailable' ? '暂不可用' : account.status === 'partial' ? '部分数据' : '已报告'}</span></div>{account.windows.length ? account.windows.map(window => <div className="quota-window" key={window.id}><div><strong>{window.durationMinutes ? windowName(window.durationMinutes) : window.name}</strong><span>剩余 <b>{Math.max(0, 100 - window.usedPercent).toFixed(0)}%</b></span></div><progress max={100} value={Math.max(0, 100 - window.usedPercent)} className={window.usedPercent >= 90 ? 'low-quota' : ''}/><footer><span>{window.name} · 已用 {window.usedPercent.toFixed(0)}%</span>{window.resetsAt && <span><Clock3 size={11}/><span className="reset-times"><strong>{quotaReset(window.resetsAt, now, timeZone).remaining}</strong><small>{quotaReset(window.resetsAt, now, timeZone).absolute}</small></span></span>}</footer></div>) : <p className="quota-unavailable">{account.reason ?? '当前登录方式未提供额度窗口'}</p>}{account.credits && <p className="usage-footnote">额外额度：{account.credits.unlimited ? '不限量' : account.credits.balance ?? (account.credits.hasCredits ? '有可用额度，余额未提供' : '无可用额外额度')}</p>}<details className="account-token-details"><summary aria-label={providerNames[account.provider] + ' Token 统计'}><BarChart3 size={16}/><span>Token 统计</span><ChevronDown size={15}/></summary><div>{account.lifetimeTokens !== undefined && <div className="account-token-total"><span>账号累计 Token</span><strong>{tokenNumber(account.lifetimeTokens)}</strong></div>}{account.daily?.length ? <div className="daily-usage"><span>最近报告的每日 Token</span>{account.daily.slice(-7).map(day => <div key={day.date}><span>{day.date}</span><strong>{tokenNumber(day.tokens)}</strong></div>)}</div> : null}{account.lifetimeTokens === undefined && !account.daily?.length && <p className="quota-unavailable">账号未返回累计或每日 Token 数据。</p>}</div></details><p className="usage-source">{account.source}</p></section>)}
    {(!provider || provider === 'claude') && <QuotaRefreshCard refresh={refresh}/>}
    {sessionId && <CurrentSessionUsage id={sessionId} refresh={refresh}/>}<SessionUsageDisclosure current={sessionId ? undefined : sessionId} refresh={refresh} other={!!sessionId}/>
    <p className="inline-note usage-timezone">重置时间按此设备时区显示：{timeZone}。来自服务端的同一时间戳，不受服务器系统时区影响。</p><p className="inline-note">额度窗口不是 Token 余额。账号接口最多每分钟更新一次；未返回的数据显示「—」。金额估算在「用量与金额」页按你填的单价计算；查看不会消耗重置额度。</p>
  </Sheet>;
}
function TokenDetails({ snapshot, cumulative }: { snapshot: TokenSnapshot | null; cumulative?: TranscriptTotals | null }) {
  const context = snapshot?.scope === 'context', rows = [['输入', snapshot?.inputTokens], ['输出', snapshot?.outputTokens], ['缓存命中', snapshot?.cachedInputTokens], ['缓存写入', snapshot?.cacheWriteTokens], ['思考', snapshot?.reasoningTokens]] as const;
  const percent = context && snapshot.contextTokens !== undefined && snapshot.contextWindow ? Math.min(100, snapshot.contextTokens / snapshot.contextWindow * 100) : undefined;
  return <>{cumulative && <><div className="token-total"><span>会话累计 Token（读取自会话记录）</span><strong>{tokenNumber(cumulative.inputTokens + cumulative.cacheReadTokens + cumulative.cacheWriteTokens + cumulative.outputTokens)}</strong></div><div className="token-breakdown">{[['新输入', cumulative.inputTokens], ['输出', cumulative.outputTokens], ['缓存读取', cumulative.cacheReadTokens], ['缓存写入', cumulative.cacheWriteTokens], ['调用次数', cumulative.calls]].map(([label, value]) => <div key={label}><span>{label}</span><strong>{tokenNumber(value as number)}</strong></div>)}</div><p className="usage-footnote">累计是每次模型调用的用量之和：同一段上下文每轮都会重新读取，所以远大于上下文大小，这是正常的。缓存读取按折扣计费。</p></>}
    {snapshot && <><div className="token-total"><span>{context ? '当前上下文占用' : '会话累计 Token'}</span><strong>{tokenNumber(context ? snapshot.contextTokens : snapshot.totalTokens)}</strong></div>{percent !== undefined && <><progress max={100} value={percent} className={percent >= 85 ? 'low-quota' : ''}/><p className="usage-footnote">已占模型上下文窗口 {percent.toFixed(1)}%（窗口 {tokenNumber(snapshot.contextWindow)}）。接近上限时代理会自动压缩历史。</p></>}<div className="token-breakdown">{rows.map(([label, value]) => <div key={label}><span>{context ? label + '（最近一次）' : label}</span><strong>{tokenNumber(value)}</strong></div>)}</div>{!context && snapshot.contextWindow !== undefined && <p className="usage-footnote">模型上下文窗口 {tokenNumber(snapshot.contextWindow)} Token</p>}<p className="usage-footnote">缓存命中包含在输入中，思考 Token 包含在输出中；各项不重复相加。{context && '上面是最近一次模型调用的数据，用来判断上下文是否快满，不是累计。'}</p><p className="usage-source">{snapshot.source} · {new Date(snapshot.updatedAt).toLocaleTimeString('zh-CN')}</p></>}</>;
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
  return <section className="quota-card quota-refresh" aria-label="定时刷新额度"><div className="quota-title"><span className="quota-symbol claude">✳</span><div><h3>定时发送「{settings.message}」</h3><small>让 Claude 5 小时额度窗口按你想要的时间开始计时</small></div><button className={'toggle-pill ' + (settings.enabled ? 'on' : '')} role="switch" aria-checked={settings.enabled} disabled={busy} onClick={() => void save({ enabled: !settings.enabled })}>{settings.enabled ? '已开启' : '已关闭'}</button></div>
    <div className="refresh-times">{settings.times.map(value => <button key={value} disabled={busy} aria-label={'删除 ' + value} onClick={() => void save({ times: settings.times.filter(item => item !== value) })}>{value} ×</button>)}{!settings.times.length && <span className="quota-unavailable">没有固定时间</span>}<input type="time" aria-label="新增发送时间" value={time} onChange={e => setTime(e.target.value)}/><button disabled={busy || !time || settings.times.includes(time) || settings.times.length >= 8} onClick={() => void save({ times: [...settings.times, time].sort() })}>添加</button></div>
    <label className="refresh-option"><input type="checkbox" checked={settings.afterReset} disabled={busy} onChange={e => void save({ afterReset: e.target.checked })}/>5 小时窗口结束后立即发送，尽快开启新窗口</label>
    <p className="usage-footnote">下次固定发送：{settings.enabled ? clock(state.nextAt) : '未开启'} · 上次：{clock(state.lastRunAt)}{state.lastMessage && ' · ' + state.lastMessage}</p>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <button className="secondary" disabled={busy} onClick={() => void run(() => api<QuotaRefreshView>('/api/usage/refresh/run', { method: 'POST', body: '{}' }))}>{busy ? '处理中…' : '立即发送一次'}</button>
    <p className="usage-footnote">服务器用 Haiku 发一条极短消息，不保留会话，消耗可忽略。时间为服务器本地时区。</p></section>;
}
function CurrentSessionUsage({ id, refresh }: { id: string; refresh: number }) {
  const [snapshot, setSnapshot] = useState<TokenSnapshot | null>(null), [cumulative, setCumulative] = useState<TranscriptTotals | null>(null), [reason, setReason] = useState(''), [reading, setReading] = useState(true);
  useEffect(() => {
    let live = true; setReading(true); setReason('');
    void api<{ snapshot: TokenSnapshot | null; cumulative?: TranscriptTotals | null; reason?: string }>('/api/usage/sessions/' + encodeURIComponent(id)).then(data => { if (live) { setSnapshot(data.snapshot); setCumulative(data.cumulative ?? null); setReason(data.reason ?? ''); } }).catch(e => { if (live) setReason(String(e)); }).finally(() => { if (live) setReading(false); });
    return () => { live = false; };
  }, [id, refresh]);
  return <section className="selected-session-usage" aria-label="本会话统计"><h3>本会话 Token</h3>{reading ? <p className="quota-unavailable">正在读取会话用量…</p> : snapshot || cumulative ? <TokenDetails snapshot={snapshot} cumulative={cumulative}/> : <p className="quota-unavailable">{reason || '尚未报告会话用量'}</p>}</section>;
}
function SessionUsageDisclosure({ current, refresh, other }: { current?: string; refresh: number; other?: boolean }) {
  const [open, setOpen] = useState(false);
  return <details className="session-usage-disclosure" onToggle={event => setOpen(event.currentTarget.open)}><summary><BarChart3 size={19}/><span>{other ? '查看其他会话' : '按会话查看 Token'}<small>选择会话，查看已报告的统计</small></span><ChevronDown size={16}/></summary>{open && <SessionUsageBrowser current={current} refresh={refresh}/>}</details>;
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
  return <div className="session-usage-browser"><div className="usage-provider-tabs" role="group" aria-label="统计代理筛选">{[['', '全部'], ['claude', 'Claude'], ['codex', 'Codex']].map(([id, label]) => <button key={id} aria-pressed={id === provider} className={id === provider ? 'selected' : ''} onClick={() => { if (id !== provider) { setSelected(undefined); setProvider(id); setOffset(0); } }}>{label}</button>)}</div><label className="usage-search"><Search size={16}/><input aria-label="搜索会话统计" placeholder="会话名称、项目或编号" value={search} onChange={e => setSearch(e.target.value)}/></label>{warning && <p className="inline-note">{warning}</p>}{error && <div className="error-banner" role="alert">{error}</div>}<div className="usage-session-list" role="group" aria-label="选择统计会话">{rows.map(row => <button key={row.provider + ':' + row.sessionId} disabled={busy} aria-pressed={selected === row.sessionId} className={selected === row.sessionId ? 'selected' : ''} onClick={() => setSelected(row.sessionId)}><span><strong>{row.title}</strong><small>{providerNames[row.provider]} · {row.projectName}</small></span><span className="usage-session-number">{row.cumulativeTokens !== undefined ? tokenNumber(row.cumulativeTokens) : row.snapshot ? tokenNumber(row.snapshot.scope === 'thread' ? row.snapshot.totalTokens : row.snapshot.contextTokens) : '—'}<small>{row.cumulativeTokens !== undefined || row.snapshot?.scope === 'thread' ? '会话累计' : row.snapshot ? '上下文占用' : '尚未报告'}</small></span>{selected === row.sessionId && <Check size={14}/>}</button>)}</div>{!busy && !rows.length && <p className="quota-unavailable">没有符合条件的会话。首轮报告用量后会保留统计。</p>}<div className="usage-list-footer"><span>{busy ? '正在读取…' : `${total} 个会话`}</span>{more && <button disabled={busy} onClick={() => setOffset(rows.length)}>加载更多</button>}</div>{selected && <section className="selected-session-usage" aria-label="所选会话统计"><h3>{rows.find(row => row.sessionId === selected)?.title ?? '当前会话'}</h3>{reading ? <p className="quota-unavailable">正在读取会话用量…</p> : snapshot || cumulative ? <TokenDetails snapshot={snapshot} cumulative={cumulative}/> : <p className="quota-unavailable">{reason || '尚未报告会话用量'}</p>}</section>}</div>;
}
export function SessionTokenButton({ sessionId, provider }: { sessionId: string; provider: 'claude' | 'codex'; changed: number }) {
  const [open, setOpen] = useState(false);
  return <><button className="session-token-button" aria-label="查看本会话 Token 与额度" title="Token 与额度" onClick={() => setOpen(true)}><BarChart3 size={19}/></button>{open && createPortal(<UsagePanel sessionId={sessionId} provider={provider} close={() => setOpen(false)}/>, document.body)}</>;
}
