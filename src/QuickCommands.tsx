import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ChevronDown, LoaderCircle, RefreshCw, Search } from 'lucide-react';
import { api } from './api';
import { Sheet } from './Files';
import { groupCommands, searchCommands, triggerOf, type CommandEntry } from '../shared/commands';
import type { DocEntry } from '../shared/extensions';
import type { Conversation } from '../shared/protocol';

// 代理自带、在手机端也能直接执行的命令；/compact 等不需要参数的命令点一下就发送。
type Curated = { name: string; description: string; hint?: string; instant?: boolean };
const curated: Record<'claude' | 'codex', Curated[]> = {
  claude: [
    { name: 'compact', description: '压缩上下文：总结之前的对话，释放上下文空间', hint: '[保留重点]' },
    { name: 'context', description: '查看当前上下文占用', instant: true },
    { name: 'cost', description: '查看订阅额度与本机用量', instant: true },
    { name: 'init', description: '分析项目并生成 CLAUDE.md' },
    { name: 'code-review', description: '审查当前改动' },
    { name: 'security-review', description: '对当前分支做安全审查' }
  ],
  codex: [{ name: 'compact', description: '压缩上下文：总结之前的对话，释放上下文空间', instant: true }]
};
const fromDoc = (item: DocEntry): CommandEntry => ({ name: item.name, description: item.description || '自定义命令', hint: item.hint, aliases: [], source: 'user' });

/**
 * 当前会话可用的全部命令。清单由服务器向代理实时读取：Claude Code 的斜杠命令与 Skill（用户、项目、插件），
 * Codex 的 Skill（用 $ 调用）。读取失败时退回到只列出自定义命令文件，面板仍然可用。
 */
export function useCommands(conversation: Conversation) {
  const { provider, sessionId } = conversation;
  const [fetched, setFetched] = useState<CommandEntry[]>([]), [loading, setLoading] = useState(false), [failed, setFailed] = useState(false), latest = useRef(0);
  const reload = useCallback(async () => {
    const ticket = ++latest.current; setLoading(true);
    const docs = () => api<DocEntry[]>(`/api/agents/${provider}/docs/commands`).then(list => list.map(fromDoc)).catch(() => [] as CommandEntry[]);
    let list: CommandEntry[] = [], broken = false;
    try { list = await api<CommandEntry[]>(`/api/conversations/${encodeURIComponent(sessionId)}/commands`); } catch { broken = true; }
    // Claude Code 的清单已含自定义命令；Codex 的 Skill 清单不含 ~/.codex/prompts，需要另外读取。
    if (broken || provider === 'codex') list = [...list, ...await docs()];
    if (ticket !== latest.current) return;
    setFetched(list); setFailed(broken); setLoading(false);
  }, [provider, sessionId]);
  useEffect(() => { void reload(); return () => { latest.current++; }; }, [reload]);
  const commands = useMemo<CommandEntry[]>(() => {
    const base = curated[provider];
    return [...base.map(item => ({ name: item.name, description: item.description, hint: item.hint ?? '', aliases: [], source: 'builtin' as const })), ...fetched.filter(item => item.source !== 'builtin' && !base.some(entry => entry.name === item.name))];
  }, [provider, fetched]);
  const instant = useMemo(() => new Set(curated[provider].filter(item => item.instant).map(item => item.name)), [provider]);
  return { commands, instant, loading, failed, reload };
}

const shortName = (item: CommandEntry) => item.source === 'plugin' ? item.name.slice(item.name.indexOf(':') + 1) : item.name;
/** 一条命令占两行：名称与一句说明。只有内容确实放不下时才给展开按钮。 */
function CommandRow({ item, direct, open, toggle, pick }: { item: CommandEntry; direct: boolean; open: boolean; toggle: () => void; pick: (item: CommandEntry, instant: boolean) => void }) {
  const mark = triggerOf(item), short = mark + shortName(item), full = mark + item.name, description = item.description || '自定义命令';
  const row = useRef<HTMLDivElement>(null), [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    if (open || !row.current) return;
    const measure = () => setClipped([...row.current!.querySelectorAll('strong, i, small')].some(node => node.scrollWidth > node.clientWidth + 1));
    measure();
    const observer = new ResizeObserver(measure); observer.observe(row.current);
    return () => observer.disconnect();
  }, [open, short, item.hint, description]);
  const more = open || clipped || full !== short || description.includes('\n');
  return <div ref={row} className={'command-row' + (open ? ' open' : '')}>
    <button className="command-pick" onClick={() => pick(item, direct)}>
      <span className="command-name"><strong>{short}</strong>{item.hint && <i>{item.hint}</i>}{item.source === 'project' && <em>项目</em>}{direct && <ArrowUp size={14} aria-label="点按直接发送"/>}</span>
      <small>{description}</small>
      {open && full !== short && <code>{full}</code>}
    </button>
    {more ? <button className="command-more" aria-label={`${open ? '收起' : '展开'} ${full} 的说明`} aria-expanded={open} onClick={toggle}><ChevronDown size={16}/></button> : <span className="command-more" aria-hidden="true"/>}
  </div>;
}

type Props = { agent: string; commands: CommandEntry[]; instant: Set<string>; loading: boolean; failed: boolean; processing: boolean; reload: () => Promise<void>; pick: (item: CommandEntry, instant: boolean) => void; close: () => void };
export function QuickCommands({ agent, commands, instant, loading, failed, processing, reload, pick, close }: Props) {
  // 默认停在“常用”；其他来源和“全部”点标签切换，搜索时总是搜全部。
  const [query, setQuery] = useState(''), [only, setOnly] = useState('builtin'), [expanded, setExpanded] = useState('');
  // 每次打开都重新读取：刚装好的 Skill 立刻就能看到。
  useEffect(() => { void reload(); }, [reload]);
  const searching = !!query.trim(), groups = useMemo(() => groupCommands(searching ? searchCommands(commands, query) : commands, agent), [commands, query, searching, agent]);
  const all = useMemo(() => groupCommands(commands, agent), [commands, agent]), chosen = !searching && only && all.some(group => group.id === only) ? only : '', visible = chosen ? groups.filter(group => group.id === chosen) : groups;
  return <Sheet title="快速命令" close={close}>
    <div className="command-search"><label><Search size={16}/><input type="search" aria-label="搜索命令" placeholder="搜索命令名称或说明" value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false}/></label><button className="icon-button" aria-label="重新读取命令列表" title="重新读取（刚安装的 Skill 会出现在这里）" disabled={loading} onClick={() => void reload()}>{loading ? <LoaderCircle size={17} className="spin"/> : <RefreshCw size={17}/>}</button></div>
    {!searching && all.length > 1 && <div className="command-chips" role="group" aria-label="按来源筛选">{all.map(group => <button key={group.id} aria-pressed={chosen === group.id} onClick={() => setOnly(group.id)}>{group.label}</button>)}<button aria-pressed={!chosen} onClick={() => setOnly('')}>全部</button></div>}
    {failed && <p className="inline-note">暂时读不到完整的 Skill 列表，只显示常用命令和自定义命令。可以点搜索框旁的刷新重试。</p>}
    {visible.map(group => <section key={group.id} className="command-group" aria-label={group.title}>
      <h3>{group.title}<span>{group.items.length}</span></h3>
      <div className="quick-commands">{group.items.map(item => <CommandRow key={item.name} item={item} direct={triggerOf(item) === '/' && instant.has(item.name)} open={expanded === item.name} toggle={() => setExpanded(expanded === item.name ? '' : item.name)} pick={pick}/>)}</div>
    </section>)}
    {!visible.length && <div className="empty command-empty"><p>{loading ? '正在读取命令…' : query.trim() ? '没有匹配的命令' : '还没有可用命令'}</p></div>}
    <p className="inline-note">{processing ? 'AI 正在工作，完成或停止后再执行命令。' : '点一下会把命令填进输入框，补充内容后再发送；' + (commands.some(item => triggerOf(item) === '$') ? 'Skill 用 $名称 调用；' : '') + '带向上箭头的命令点一下直接发送。新装的 Skill 点刷新即可出现。'}</p>
  </Sheet>;
}
