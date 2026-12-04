import { useState } from 'react';
import { ChevronDown, HardDrive, LoaderCircle, MoreHorizontal, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { Tide } from './Tide';
import { api, cloud, post } from './api';
import { Sheet, bytes, modifiedLabel } from './Files';
import { diskLevel, volumesOf, worstVolume } from '../shared/disks';
import { rememberStart } from './last-start';
import type { Conversation, FileLocation, Provider, ServerStatus } from '../shared/protocol';

export const providerNames = { claude: 'Claude Code', codex: 'Codex' } as const;
const providers = ['claude', 'codex'] as const;
// 两段各自不断行，放不下时只在逗号处换行。
const taglines = { claude: ['理解任务，', '协助规划与实现'], codex: ['编写代码，', '检查与执行任务'] } as const;
export const AgentMark = ({ provider }: { provider: Provider }) => <span className={'agent-mark ' + provider} aria-hidden="true">{provider === 'claude' ? '✳' : '⌘'}</span>;

type Project = { key: string; name: string; path?: string; items: Conversation[] };
function projectGroups(items: Conversation[]): Project[] {
  const groups = new Map<string, Project>();
  for (const item of items) {
    const key = item.projectPath ?? item.projectId ?? item.projectDisplayName;
    const group = groups.get(key) ?? { key, name: item.projectDisplayName, path: item.projectPath, items: [] };
    group.items.push(item); groups.set(key, group);
  }
  return [...groups.values()];
}

type Props = {
  status?: ServerStatus; conversations: Conversation[]; refreshing: boolean; refresh: () => void;
  expanded: Record<string, boolean>; toggle: (key: string, open: boolean) => void;
  open: (value: Conversation) => void; actions: (value: Conversation) => void; created: (value: Conversation) => void;
  start: (provider: Provider) => void; startElsewhere: () => void; settings: () => void; busy: boolean;
};

/** 首页只做两件事：开始一个会话、接着做最近的会话。其余状态只在出问题时出现。 */
export function Home({ status, conversations, refreshing, refresh, expanded, toggle, open, actions, created, start, startElsewhere, settings, busy }: Props) {
  const [adding, setAdding] = useState<Project>();
  const tight = status ? worstVolume(volumesOf(status)) : undefined, level = tight ? diskLevel(tight) : 'ok';
  return <div className="home">
    {tight && level !== 'ok' && <button className={'alert-row disk-warning ' + level} onClick={settings}><HardDrive size={18}/><span>{level === 'critical' ? '磁盘即将写满' : '磁盘空间紧张'}，剩 {bytes(tight.free)}</span></button>}
    <section className="home-hero"><span className="eyebrow">YOUR REMOTE WORKSPACE</span><h1>工作，随时接续。</h1><p>电脑不在身边，工作依然在线。</p><Tide moving={busy}/></section>
    <header className="section-title"><h2>选择 AI 助手</h2><span>在服务器上运行</span></header>
    <div className="start-tiles" role="group" aria-label="新建会话">{providers.map(id => { const info = status?.providers.find(item => item.id === id), problem = !info ? '' : !info.installed ? '未安装' : info.authorized ? '' : '待授权'; return <button key={id} className={'start-tile ' + id} aria-label={'新建 ' + providerNames[id] + ' 会话'} onClick={() => start(id)}><span className="start-tile-head"><AgentMark provider={id}/><Plus size={16}/></span><strong>{providerNames[id]}</strong><small className={problem ? 'warn' : undefined}>{problem || taglines[id].map(part => <span key={part}>{part}</span>)}</small></button>; })}</div>
    <header className="section-title"><h2>最近会话</h2><button className="icon-button" aria-label="刷新工作台" onClick={refresh}><RefreshCw size={18} className={refreshing ? 'spin' : ''}/></button></header>
    {conversations.length ? <div className="conversation-list">{projectGroups(conversations).map((group, index) => { const shown = expanded[group.key] ?? index === 0; return <section className="project-group" key={group.key}>
      <div className="project-bar"><button className="project-header" aria-expanded={shown} onClick={() => toggle(group.key, !shown)}><ChevronDown size={16}/><strong>{group.name}</strong><small>{group.items.length}</small></button>{group.path && <button className="icon-button" aria-label={'在 ' + group.name + ' 中新建会话'} onClick={() => setAdding(group)}><Plus size={19}/></button>}</div>
      {shown && group.items.map(item => <div className="conversation-row" key={item.sessionId}><button className="conversation-open" onClick={() => open(item)}><AgentMark provider={item.provider}/><span className="conversation-label"><strong>{item.sessionTitle}</strong><small>{providerNames[item.provider]}{item.lastActivity ? ' · ' + modifiedLabel(new Date(item.lastActivity).getTime()) : ''}</small></span></button><button className="icon-button" aria-label={'会话操作 ' + item.sessionTitle} onClick={() => actions(item)}><MoreHorizontal size={19}/></button></div>)}
    </section>; })}</div> : <div className="empty"><p>还没有会话</p></div>}
    <p className="home-note"><ShieldCheck size={14}/>项目与任务，由你的服务器管理。</p>
    {adding && <ProjectStart project={adding} created={value => { setAdding(undefined); created(value); }} elsewhere={() => { setAdding(undefined); startElsewhere(); }} close={() => setAdding(undefined)}/>}
  </div>;
}

/** 项目和目录已经由所点的位置决定，只剩“用哪个代理”这一个选择，选完直接建好。 */
function ProjectStart({ project, created, elsewhere, close }: { project: Project; created: (value: Conversation) => void; elsewhere: () => void; close: () => void }) {
  const [busy, setBusy] = useState<Provider>(), [error, setError] = useState('');
  async function create(provider: Provider) {
    setBusy(provider); setError('');
    try {
      const [roots, known] = await Promise.all([api<{ id: string; path: string }[]>('/api/roots'), cloud<{ fullPath: string; displayName: string }[]>('/projects?skipSync=1')]);
      const directory = project.path!;
      const root = roots.filter(item => directory === item.path || directory.startsWith(item.path.replace(/\/$/, '') + '/')).sort((a, b) => b.path.length - a.path.length)[0];
      // 项目目录不在任何文件模块里时，交给完整的新建面板选择目录。
      if (!root) { elsewhere(); return; }
      const cwd: FileLocation = { root: root.id, path: directory.slice(root.path.replace(/\/$/, '').length).replace(/^\//, '') };
      const name = known.find(item => item.fullPath === directory)?.displayName ?? project.name;
      const value = await post<Conversation>('/api/conversations', { provider, projectName: name, title: '', cwd, createDirectory: false });
      rememberStart(provider, cwd); created(value);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(undefined); }
  }
  return <Sheet title={'在「' + project.name + '」中新建'} close={busy ? () => {} : close}>
    <div className="group">{providers.map(id => <button key={id} className="row" disabled={!!busy} onClick={() => void create(id)}><AgentMark provider={id}/><span>{providerNames[id]}</span>{busy === id && <LoaderCircle size={17} className="spin"/>}</button>)}</div>
    {error && <div className="error-banner" role="alert">{error}</div>}
  </Sheet>;
}
