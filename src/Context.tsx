import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { LoaderCircle, RefreshCw } from 'lucide-react';
import { api } from './api';
import { Sheet } from './Files';
import { compactTokens } from './format';
import { contextSegments, percentOf, slotOf, type ContextBreakdown, type ContextItem, type ContextSummary } from '../shared/context';

const path = (sessionId: string) => `/api/conversations/${encodeURIComponent(sessionId)}/context`;
const share = (value: number) => value > 0 && value < 0.1 ? '<0.1%' : value.toFixed(value < 10 ? 1 : 0) + '%';

/** 标题下方的小标签：一眼看到上下文用了几成，点开看组成。 */
export function ContextChip({ sessionId, changed }: { sessionId: string; changed: number }) {
  const [summary, setSummary] = useState<ContextSummary>({}), [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    // 运行中用量事件很密，稍等片刻合并读取。
    const timer = setTimeout(() => { void api<ContextSummary>(path(sessionId) + '/summary').then(data => { if (live && data.used !== undefined) setSummary(data); }).catch(() => {}); }, 600);
    return () => { live = false; clearTimeout(timer); };
  }, [sessionId, changed]);
  const percent = percentOf(summary.used, summary.window);
  return <><button type="button" className={'context-chip' + (percent === undefined ? '' : percent >= 80 ? ' known high' : ' known')} aria-label={percent === undefined ? '查看上下文' : `查看上下文，已用 ${Math.round(percent)}%`} onClick={() => setOpen(true)}>
    <i aria-hidden="true" style={{ '--fill': `${percent ?? 0}%` } as React.CSSProperties}/><span>上下文</span>{percent === undefined ? '' : `${Math.round(percent)}%`}
  </button>{open && createPortal(<ContextSheet sessionId={sessionId} close={() => setOpen(false)}/>, document.body)}</>;
}

function Items({ title, items }: { title: string; items?: ContextItem[] }) {
  if (!items?.length) return null;
  return <details className="stats-details"><summary>{title}<span>{items.length}</span></summary><ul className="stats-list">{items.map(item => <li key={item.name}><span>{item.name}</span><strong>{compactTokens(item.tokens)}</strong></li>)}</ul></details>;
}

export function ContextSheet({ sessionId, close }: { sessionId: string; close: () => void }) {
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
  const deferred = data?.categories.filter(item => item.kind === 'deferred') ?? [];
  return <Sheet title="上下文占用" close={close}>
    <div className="stats-head"><p>{data?.model ?? '当前会话'}</p><button className="icon-button" aria-label="重新读取上下文" disabled={busy} onClick={() => void load()}><RefreshCw size={18} className={busy ? 'spin' : ''}/></button></div>
    {busy && !data && <div className="empty"><LoaderCircle className="spin"/><p>正在读取上下文…</p></div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {!busy && !error && !data && <p className="inline-note">还没有可读取的上下文。发送第一条消息、等代理回复后再来看。</p>}
    {data && <>
      <div className="stats-hero"><strong>{percent === undefined ? compactTokens(data.used) : share(percent)}</strong><span>已用 {compactTokens(data.used)}{data.window ? ` / 窗口 ${compactTokens(data.window)}` : ''}</span></div>
      <div className="context-bar" role="img" aria-label={contextSegments(data).map(item => `${item.label} ${compactTokens(item.tokens)}`).join('，') + (data.window ? `，窗口共 ${compactTokens(data.window)}` : '')}>
        {contextSegments(data).map(item => <i key={item.slot} className={'series-' + item.slot} style={{ flexBasis: `${item.tokens / total * 100}%` }} title={`${item.label} ${compactTokens(item.tokens)}`}/>)}
        <i className="context-free"/>
        {buffer > 0 && <i className="context-buffer" style={{ flexBasis: `${buffer / total * 100}%` }} title={`自动压缩预留 ${compactTokens(buffer)}`}/>}
      </div>
      <div className="context-legend">{contextSegments(data).map(item => <span key={item.slot}><i className={'series-' + item.slot}/>{item.label}</span>)}<span><i className="context-free"/>剩余</span>{buffer > 0 && <span><i className="context-buffer"/>压缩预留</span>}</div>
      <ul className="stats-list context-rows" aria-label="上下文组成">{data.categories.filter(item => item.kind !== 'deferred').map(item => <li key={item.id}><i className={item.kind === 'used' ? 'series-' + slotOf(data.provider, item.id) : item.kind === 'buffer' ? 'context-buffer' : 'context-free'}/><span>{item.label}</span><strong>{compactTokens(item.tokens)}</strong><small>{data.window ? share(item.tokens / data.window * 100) : ''}</small></li>)}</ul>
      <Items title="记忆文件" items={data.memoryFiles}/>
      <Items title="占用最多的 Skills" items={data.skills}/>
      <Items title="占用最多的 MCP 工具" items={data.mcpTools}/>
      {deferred.length > 0 && <p className="inline-note">另有{deferred.map(item => `${item.label} ${compactTokens(item.tokens)}`).join('、')}，用到时才载入，不占当前窗口。</p>}
      <p className="inline-note">{data.provider === 'codex' ? 'Codex 只报告最近一次调用的用量，没有按系统提示词、工具等分项。' : '数值来自 Claude Code 自己的统计（与 /context 相同），分项含本地估算。读取不发消息、不消耗额度。'}快满时可在快速命令里用 compact 压缩。</p>
    </>}
  </Sheet>;
}
