import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { BarChart3, ChartPie, ChevronDown, ChevronRight, LoaderCircle, RefreshCw } from 'lucide-react';
import { UsagePanel } from './Usage';
import { api } from './api';
import { Sheet } from './Files';
import { compactTokens } from './format';
import { contextSegments, percentOf, slotOf, type ContextBreakdown, type ContextItem, type ContextSummary } from '../shared/context';

const path = (sessionId: string) => `/api/conversations/${encodeURIComponent(sessionId)}/context`;
const share = (value: number) => value > 0 && value < 0.1 ? '<0.1%' : value.toFixed(value < 10 ? 1 : 0) + '%';

/** 标题栏里唯一的用量入口：圆环是上下文占用，点开看组成，再往下是本会话 Token 与额度。 */
export function ContextRing({ sessionId, provider, changed }: { sessionId: string; provider: 'claude' | 'codex'; changed: number }) {
  const [summary, setSummary] = useState<ContextSummary>({}), [open, setOpen] = useState<'context' | 'usage'>();
  useEffect(() => {
    let live = true;
    // 运行中用量事件很密，稍等片刻合并读取。
    const timer = setTimeout(() => { void api<ContextSummary>(path(sessionId) + '/summary').then(data => { if (live && data.used !== undefined) setSummary(data); }).catch(() => {}); }, 600);
    return () => { live = false; clearTimeout(timer); };
  }, [sessionId, changed]);
  const percent = percentOf(summary.used, summary.window);
  return <><button type="button" className={'context-ring' + (percent !== undefined && percent >= 80 ? ' high' : '')} aria-label={percent === undefined ? '查看上下文' : `查看上下文，已用 ${Math.round(percent)}%`} onClick={() => setOpen('context')}>
    {percent === undefined ? <ChartPie size={20} aria-hidden="true"/> : <i aria-hidden="true" style={{ '--fill': `${percent}%` } as React.CSSProperties}><b>{Math.round(percent)}</b></i>}
  </button>{open && createPortal(open === 'context' ? <ContextSheet sessionId={sessionId} usage={() => setOpen('usage')} close={() => setOpen(undefined)}/> : <UsagePanel sessionId={sessionId} provider={provider} close={() => setOpen(undefined)}/>, document.body)}</>;
}

function Items({ title, items }: { title: string; items?: ContextItem[] }) {
  if (!items?.length) return null;
  return <details className="stats-details"><summary>{title}<span>{items.length}</span><ChevronDown size={14}/></summary><ul className="stats-list">{items.map(item => <li key={item.name}><span>{item.name}</span><strong>{compactTokens(item.tokens)}</strong></li>)}</ul></details>;
}

export function ContextSheet({ sessionId, usage, close }: { sessionId: string; usage: () => void; close: () => void }) {
  const [data, setData] = useState<ContextBreakdown | null>(), [error, setError] = useState(''), [busy, setBusy] = useState(true);
  const load = useCallback(async () => {
    setBusy(true); setError('');
    try { setData((await api<{ breakdown: ContextBreakdown | null }>(path(sessionId))).breakdown); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }, [sessionId]);
  useEffect(() => { void load(); }, [load]);
  const percent = data ? percentOf(data.used, data.window) : undefined;
  const total = data?.window || data?.used || 1;
  const buffer = data?.categories.filter(item => item.kind === 'buffer').reduce((sum, item) => sum + item.tokens, 0) ?? 0;
  const dot = (item: ContextBreakdown['categories'][number]) => item.kind === 'used' ? 'series-' + slotOf(data!.provider, item.id) : item.kind === 'buffer' ? 'context-buffer' : 'context-free';
  return <Sheet title="上下文" close={close}>
    {busy && !data && <div className="empty"><LoaderCircle className="spin"/></div>}
    {error && <div className="error-banner" role="alert">{error}<button onClick={() => void load()}>重试</button></div>}
    {!busy && !error && !data && <div className="empty"><p>代理回复后显示</p></div>}
    {data && <>
      <div className="stats-hero"><strong>{percent === undefined ? compactTokens(data.used) : share(percent)}</strong><span>{compactTokens(data.used)}{data.window ? ' / ' + compactTokens(data.window) : ' · 窗口未知'}{data.model ? ' · ' + data.model : ''}</span><button className="icon-button" aria-label="重新读取上下文" disabled={busy} onClick={() => void load()}><RefreshCw size={18} className={busy ? 'spin' : ''}/></button></div>
      <div className="context-bar" role="img" aria-label={contextSegments(data).map(item => `${item.label} ${compactTokens(item.tokens)}`).join('，') + (data.window ? `，窗口共 ${compactTokens(data.window)}` : '')}>
        {contextSegments(data).map(item => <i key={item.slot} className={'series-' + item.slot} style={{ flexBasis: `${item.tokens / total * 100}%` }}/>)}
        <i className="context-free"/>
        {buffer > 0 && <i className="context-buffer" style={{ flexBasis: `${buffer / total * 100}%` }}/>}
      </div>
      <ul className="group stats-list context-rows" aria-label="上下文组成">{data.categories.filter(item => item.kind !== 'deferred').map(item => <li key={item.id}><i className={dot(item)}/><span>{item.label}</span><strong>{compactTokens(item.tokens)}</strong><small>{data.window ? share(item.tokens / data.window * 100) : ''}</small></li>)}</ul>
      <Items title="记忆文件" items={data.memoryFiles}/>
      <Items title="占用最多的 Skills" items={data.skills}/>
      <Items title="占用最多的 MCP 工具" items={data.mcpTools}/>
    </>}
    <div className="group"><button className="row" onClick={usage}><BarChart3 size={20}/><span>本会话 Token 与额度</span><ChevronRight size={17}/></button></div>
  </Sheet>;
}
