import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLive } from './live';
import { Activity, Bell, Check, ChevronDown, ChevronRight, Clock3, Copy, FolderOpen, Layers3, LoaderCircle, MessageSquare, Pencil, Plus, Server, Settings2, Square, SquareTerminal, Trash2, ShieldCheck } from 'lucide-react';
import { api, cloud, isNative, origin, post, restoreToken, saveToken, setOrigin } from './api';
import { lastStart } from './last-start';
import { UsagePanel } from './Usage';
import { Notifications, useInbox } from './Notifications';
import { nativeNotices } from './native-notices';
import type { Notice, NoticeTarget } from '../shared/notifications';
import { AgentManager } from './AgentManager';
import { Chat } from './Chat';
import { BackgroundTasks, runningCount, type RunningSession } from './BackgroundTasks';
import { useTheme } from './theme';
import { FilesPage, Sheet, DownloadBar, same } from './Files';
import { Home } from './Home';
import { Tide } from './Tide';
import { SettingsSheet } from './Settings';
import { Terminal } from './Terminal';
import { NewSession, SessionActions } from './Sessions';
import { productName, productNameZh } from '../shared/config';
import { FileRootsProvider, useFileModules } from './file-roots';
import { Servers, useServers } from './Servers';
import { normalizeOrigin, type ServerProfile } from '../shared/servers';
import { type Conversation, type FileEntry, type FileLocation, type Job, type Provider, type ServerStatus } from '../shared/protocol';

type Tab = 'work' | 'jobs' | 'files' | 'terminal';
const tabs = [{ id: 'work', label: '工作台', icon: MessageSquare }, { id: 'jobs', label: '任务', icon: Layers3 }, { id: 'files', label: '文件', icon: FolderOpen }, { id: 'terminal', label: '终端', icon: SquareTerminal }] as const;
const statusNames: Record<Job['status'], string> = { queued: '等待中', running: '运行中', cancelling: '正在取消', cancelled: '已取消', succeeded: '已完成', failed: '失败', interrupted: '已中断' };

export function App() {
  const store = useServers(), [servers, setServers] = useState(false), [target, setTarget] = useState<NoticeTarget>();
  const latest = useRef(store); latest.current = store;
  useEffect(() => {
    if (!isNative) return; let live = true; let cleanup: (() => void) | undefined;
    const open = (value: Partial<NoticeTarget>) => { const profile = latest.current.profiles.find(profile => profile.origin === value.origin); if (live && profile && value.eventId) { latest.current.select(profile); setTarget({ origin: profile.origin, eventId: value.eventId }); void nativeNotices.consumeOpen({ eventId: value.eventId }); } };
    void nativeNotices.addListener('opened', open).then(listener => { if (live) cleanup = () => { void listener.remove(); }; else void listener.remove(); });
    void nativeNotices.getPendingOpen().then(open);
    return () => { live = false; cleanup?.(); };
  }, []);
  const profileKey = JSON.stringify(store.profiles.map(({ origin, name }) => ({ origin, name })));
  useEffect(() => { if (isNative) void nativeNotices.syncServers({ servers: JSON.parse(profileKey) }).catch(() => {}); }, [profileKey]);
  return <><Workspace key={store.active.id + store.active.origin} profile={store.active} profiles={store.profiles} target={target} clearTarget={() => setTarget(undefined)} manageServers={() => setServers(true)} saveProfile={store.save}/>{servers && <Servers store={store} close={() => setServers(false)}/>}</>;
}
function Workspace({ profile, profiles, target, clearTarget, manageServers, saveProfile }: { profile: ServerProfile; profiles: ServerProfile[]; target?: NoticeTarget; clearTarget: () => void; manageServers: () => void; saveProfile: (profile: ServerProfile) => void }) {
  const [terminalVisited, setTerminalVisited] = useState(false);
  const [sessionActions, setSessionActions] = useState<Conversation>();
  const [agentConfig, setAgentConfig] = useState<Provider>();
  const [theme, setTheme] = useTheme();
  const [authenticated, setAuthenticated] = useState(false), [restoring, setRestoring] = useState(true), [tab, setTab] = useState<Tab>('work'), [status, setStatus] = useState<ServerStatus>(), [conversations, setConversations] = useState<Conversation[]>([]), [jobs, setJobs] = useState<Job[]>([]), [current, setCurrent] = useState<Conversation>(), [provider, setProvider] = useState<Provider>(() => lastStart().provider ?? 'claude'), [location, setLocation] = useState<FileLocation>({ root: 'project', path: '' }), [cwd, setCwd] = useState<FileLocation>({ root: 'project', path: '' }), [settings, setSettings] = useState(false), [newSession, setNewSession] = useState(false), [expandedProjects, setExpandedProjects] = useState<Record<string, boolean>>({}), [notice, setNotice] = useState(''), [error, setError] = useState(''), [reference, setReference] = useState<FileEntry>(), [refreshing, setRefreshing] = useState(false);
  const [usage, setUsage] = useState(false), [notifications, setNotifications] = useState(false), [background, setBackground] = useState(false), [running, setRunning] = useState<RunningSession[]>([]), [jobTarget, setJobTarget] = useState<string>();
  useEffect(() => { if (tab === 'terminal') setTerminalVisited(true); }, [tab]);
  const live = useLive(authenticated, topics => { for (const topic of topics) { if (topic === 'notifications') void inbox.refresh(); else if (topic in loaders) void loaders[topic as keyof typeof loaders]().catch(() => {}); } });
  const inbox = useInbox(authenticated, live);
  const alive = useRef(true); useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const toast = useCallback((message: string) => { setNotice(message); clearTimeout(timer.current); timer.current = setTimeout(() => setNotice(''), 5000); }, []);
  useEffect(() => { const expired = (event: Event) => { if ((event as CustomEvent<string>).detail === origin) { setAuthenticated(false); setCurrent(undefined); } }; const signedIn = (event: Event) => { if ((event as CustomEvent<string>).detail === origin) setAuthenticated(true); }; window.addEventListener('studio:unauthorized', expired); window.addEventListener('studio:login', signedIn); return () => { window.removeEventListener('studio:unauthorized', expired); window.removeEventListener('studio:login', signedIn); }; }, []);
  useEffect(() => { let live = true; void restoreToken().then(async token => { if (live && token) { await api('/api/me'); if (live) setAuthenticated(true); } }).catch(() => { if (live) void saveToken(''); }).finally(() => { if (live) setRestoring(false); }); return () => { live = false; }; }, []);
  // Background polling must not repaint the page: unchanged data keeps its identity, the spinner is only for
  // refreshes the user asked for, and a single failed poll on a flaky mobile network does not flash a banner.
  const failures = useRef(0);
  const loaders = useMemo(() => ({
    status: () => api<ServerStatus>('/api/status').then(value => setStatus(same(value))),
    sessions: () => cloud<{ conversations: Conversation[] }>('/providers/sessions/recent?limit=100').then(v => setConversations(same(v.conversations))),
    jobs: () => api<Job[]>('/api/jobs').then(value => setJobs(same(value))),
    running: () => cloud<{ sessions: RunningSession[] }>('/providers/sessions/running').then(v => setRunning(same(v.sessions ?? []))),
  }), []);
  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    const results = await Promise.allSettled(Object.values(loaders).map(load => load()));
    const failure = results.find(v => v.status === 'rejected');
    failures.current = failure ? failures.current + 1 : 0;
    if (!failure) setError(''); else if (!quiet || failures.current > 1) setError(String(failure.reason));
    if (!quiet) setRefreshing(false);
  }, [loaders]);
  // With server push connected, polling is only a slow safety net.
  useEffect(() => {
    if (!authenticated) return; void refresh(true);
    const interval = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(true); }, live ? 60000 : 12000);
    const wake = () => { if (document.visibilityState === 'visible') void refresh(true); };
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', wake); };
  }, [authenticated, refresh, live]);
  useEffect(() => {
    if (!isNative) return;
    let cleanup: (() => void) | undefined;
    void import('@capacitor/app').then(async ({ App: NativeApp }) => {
      const listener = await NativeApp.addListener('backButton', () => {
        const picture = document.querySelector<HTMLButtonElement>('.img-zoom-close');
        if (picture) picture.click();
        else if (document.querySelector('.viewer .icon-button')) (document.querySelector('.viewer .icon-button') as HTMLButtonElement).click();
        else if (document.querySelector('.sheet header .icon-button')) (Array.from(document.querySelectorAll<HTMLButtonElement>('.sheet header .icon-button')).at(-1))?.click();
        else if (document.querySelector('.terminal-page.is-fullscreen')) document.querySelector<HTMLButtonElement>('[aria-label="退出终端全屏"]')?.click();
        else if (tab === 'files' && document.querySelectorAll('.files-page .breadcrumbs button').length > 1) {
          // 文件页先逐级回到上一层文件夹，到顶后再回首页。
          const crumbs = document.querySelectorAll<HTMLButtonElement>('.files-page .breadcrumbs button'); crumbs[crumbs.length - 2].click();
        }
        else if (current) setCurrent(undefined);
        else if (tab !== 'work') setTab('work');
        else void NativeApp.minimizeApp();
      }); cleanup = () => { void listener.remove(); };
    }); return () => cleanup?.();
  }, [current, tab]);
  async function openNotice(item: Notice) {
    let targetConversation: Conversation | undefined;
    let targetJobs: Job[] | undefined;
    if (item.sessionId) targetConversation = await api<Conversation>('/api/conversations/' + encodeURIComponent(item.sessionId));
    else if (item.jobId) {
      targetJobs = await api<Job[]>('/api/jobs');
      if (!targetJobs.some(job => job.id === item.jobId)) throw new Error('对应任务已删除，请查看其他提醒');
    }
    if (!alive.current) return;
    await post(`/api/notifications/${item.id}/read`, {});
    if (!alive.current) return;
    setNotifications(false); setBackground(false); setSettings(false); setUsage(false); setNewSession(false); setSessionActions(undefined);
    if (targetConversation) { setCurrent(targetConversation); setTab('work'); }
    else if (targetJobs) { setJobs(targetJobs); setJobTarget(item.jobId); setTab('jobs'); }
    void inbox.refresh();
  }
  const targetId = target?.origin === profile.origin ? target.eventId : undefined;
  useEffect(() => {
    if (!authenticated || !targetId) return; let live = true;
    void api<Notice>('/api/notifications/' + encodeURIComponent(targetId)).then(item => { if (live) return openNotice(item); }).catch(e => { if (live) { toast(String(e)); setNotifications(true); } }).finally(() => { if (live) clearTarget(); });
    return () => { live = false; };
  }, [authenticated, targetId]);
  function terminal(value: FileLocation) { setCwd(value); setTab('terminal'); }
  const openFolder = useCallback((value: FileLocation) => { setLocation({ root: value.root, path: value.path }); setTab('files'); }, []);
  if (restoring) return <div className="launch"><img src="/brand.svg" alt={productName}/><span>正在连接工作台…</span></div>;
  if (!authenticated) return <Login profile={profile} manageServers={manageServers} saveProfile={saveProfile} done={() => setAuthenticated(true)}/>;
  const chatting = !!current && tab === 'work';
  // 聊天页只保留一条标题栏：只有别处在等你回应、或本会话在后台运行时，才临时多出对应图标。
  const waiting = !!inbox.page?.items.some(item => ['approval', 'question'].includes(item.type) && !item.resolvedAt && item.sessionId !== current?.sessionId);
  const backstage = running.some(item => item.sessionId === current?.sessionId && item.background);
  const bell = <button className="icon-button inbox-button" aria-label="打开提醒中心" onClick={() => setNotifications(true)}><Bell size={20}/>{!!inbox.page?.unread && <i>{inbox.page.unread > 99 ? '99+' : inbox.page.unread}</i>}</button>;
  const activity = <button className="icon-button inbox-button" aria-label="后台任务" onClick={() => setBackground(true)}><Activity size={20}/>{runningCount(running) > 0 && <i>{runningCount(running)}</i>}</button>;
  const attention = waiting || backstage ? <span className="chat-attention">{backstage && activity}{waiting && bell}</span> : null;
  function startSession(value: Conversation) { setCurrent(value); setConversations(list => [value, ...list.filter(item => item.sessionId !== value.sessionId)]); setProvider(value.provider); setTab('work'); setNewSession(false); }
  return <FileRootsProvider><div className={"app-shell" + (current && tab === "work" ? " has-chat" : "")}>
    <aside className="desktop-rail"><a className="wordmark" href="#" onClick={e => { e.preventDefault(); setCurrent(undefined); setTab('work'); }}><img src="/brand.svg" alt=""/><span>{productName}<small>{productNameZh}</small></span></a><nav>{tabs.map(t => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}><t.icon size={20}/>{t.label}{t.id === 'jobs' && jobs.some(j => j.status === 'running') && <span className="dot green"/>}</button>)}</nav><button className="rail-settings" onClick={() => setSettings(true)}><Settings2 size={19}/>工作台设置</button></aside>
    <main className={'main-content ' + (current && tab === 'work' ? 'chat-main' : '')}>
      <header className="top-bar"><button className="mobile-brand" aria-label="回到首页" onClick={() => { setCurrent(undefined); setTab('work'); }}><img src="/brand.svg" alt=""/><span>{productName}</span></button><div className="desktop-breadcrumb">{chatting ? current.sessionTitle : tabs.find(t => t.id === tab)?.label}</div><div className="top-actions"><button aria-label="切换服务器" onClick={manageServers} className={'connection-pill server-switch ' + (status?.cloudcli ? 'online' : '')}><span className="dot"/><span>{profile.name}</span></button>{activity}{bell}<button className="icon-button" aria-label="工作台设置" onClick={() => setSettings(true)}><Settings2 size={20}/></button></div></header>
      {error && <div className="error-banner compact"><span>{error}</span><button onClick={() => void refresh()}>重试</button></div>}
      {tab === 'work' && (current ? <Chat key={current.sessionId} conversation={current} attention={attention} back={() => { setCurrent(undefined); void refresh(); }} reference={reference} clearReference={() => setReference(undefined)} toast={toast} manage={() => setSessionActions(current)} openFolder={openFolder}/> : <Home status={status} conversations={conversations} refreshing={refreshing} refresh={() => void refresh()} expanded={expandedProjects} toggle={(key, open) => setExpandedProjects(value => ({ ...value, [key]: open }))} open={value => { setCurrent(value); setProvider(value.provider); }} actions={setSessionActions} created={startSession} busy={runningCount(running) > 0 || jobs.some(job => job.status === 'running')} start={value => { setProvider(value); setNewSession(true); }} startElsewhere={() => setNewSession(true)} settings={() => setSettings(true)}/>)}
      {tab === 'jobs' && <JobsPage live={live} target={jobTarget} clearTarget={() => setJobTarget(undefined)} jobs={jobs} refresh={refresh} toast={toast} openOutputs={() => { void api<{ id: string }[]>('/api/roots').then(roots => { setLocation({ root: roots.find(root => root.id === 'outputs')?.id ?? roots[0].id, path: '' }); setTab('files'); }).catch(e => toast(String(e))); }}/>}
      {tab === 'files' && <FilesPage location={location} setLocation={setLocation} terminal={terminal} reference={entry => { setReference(entry); setTab('work'); if (!current) setNewSession(true); }} toast={toast}/>}
      {(terminalVisited || tab === 'terminal') && <div className="terminal-container" hidden={tab !== 'terminal'}><Terminal active={tab === 'terminal'} cwd={cwd} status={status} toast={toast}/></div>}
    </main>
    {!(current && tab === 'work') && <nav className="bottom-nav" aria-label="主导航">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'active' : ''} onClick={() => setTab(t.id)}><span><t.icon size={21} strokeWidth={tab === t.id ? 2 : 1.6}/>{t.id === 'jobs' && jobs.some(j => j.status === 'running') && <i/>}</span>{t.label}</button>)}</nav>}
    {newSession && <NewSession provider={provider} setProvider={setProvider} initialCwd={location} close={() => setNewSession(false)} created={startSession}/>}
    {sessionActions && <SessionActions conversation={sessionActions} updated={value => { setConversations(list => list.map(item => item.sessionId === value.sessionId ? value : item)); if (current?.sessionId === value.sessionId) setCurrent(value); setSessionActions(undefined); toast('会话名称已更新'); }} close={() => setSessionActions(undefined)} deleted={() => { const id = sessionActions.sessionId; setSessionActions(undefined); setConversations(list => list.filter(item => item.sessionId !== id)); if (current?.sessionId === id) setCurrent(undefined); toast('会话已删除，项目文件已保留'); void refresh(); }}/>}
    {usage && <UsagePanel close={() => setUsage(false)}/>}
    <DownloadBar/>
    {background && <BackgroundTasks sessions={running} conversations={conversations} refresh={refresh} open={value => { setTab('work'); setCurrent(value); }} close={() => setBackground(false)} toast={toast}/>}
    {notifications && <Notifications inbox={inbox} profiles={profiles} close={() => setNotifications(false)} open={openNotice} toast={toast}/>}
    {agentConfig && <AgentManager provider={agentConfig} close={() => setAgentConfig(undefined)} toast={toast}/>}
    {settings && <SettingsSheet theme={theme} setTheme={setTheme} status={status} toast={toast} close={() => setSettings(false)} usage={() => setUsage(true)} notifications={() => setNotifications(true)} servers={manageServers} agent={setAgentConfig} signedOut={() => setAuthenticated(false)}/>}
    {notice && <div className="toast" role="status">{notice}</div>}
  </div></FileRootsProvider>;
}
function Login({ done, profile, manageServers, saveProfile }: { done: () => void; profile: ServerProfile; manageServers: () => void; saveProfile: (profile: ServerProfile) => void }) {
  const [address, setAddress] = useState(profile.origin), [username, setUsername] = useState(profile.username), [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { setAddress(profile.origin); setUsername(profile.username); setPassword(''); }, [profile.origin, profile.username]);
  async function login(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const target = normalizeOrigin(address); setOrigin(target);
      const result = await post<{ token: string }>('/api/login', { username: username.trim(), password });
      await saveToken(result.token, target); setPassword('');
      // 登录成功才把改动的地址写回当前服务器；保存会让工作台重新挂载并读取该地址的令牌。
      if (target !== profile.origin || username.trim() !== profile.username) saveProfile({ ...profile, origin: target, username: username.trim() });
      if (origin === target) done();
    }
    catch(e) { setOrigin(profile.origin); setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return <div className="login-page"><div className="login-brand"><img src="/brand.svg" alt=""/><strong>{productName}<span>{productNameZh}</span></strong></div><header className="login-hero"><span className="eyebrow">YOUR WORKSPACE, ANYWHERE.</span><h1>工作不必等。<br/><span>工作台，随身带。</span></h1><p>连接你的服务器，继续手头的工作。</p><Tide moving={busy}/></header><form className="login-card" aria-label="登录" onSubmit={e => void login(e)}><button type="button" className="login-server-button" aria-label="切换服务器" onClick={manageServers}><Server size={18}/><span>{profile.name}</span><ChevronDown size={16}/></button><label className="field">服务器地址<input type="url" autoCapitalize="none" autoCorrect="off" value={address} onChange={e => setAddress(e.target.value)} placeholder="https://" required/></label><label className="field">工作台账号<input autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} required/></label><label className="field">密码<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required/></label>{error && <div className="error-banner" role="alert">{error}</div>}<button className="primary full" disabled={busy}>{busy && <LoaderCircle size={18} className="spin"/>}{busy ? '正在连接…' : '进入工作台'}</button><p className="login-security"><ShieldCheck size={14}/>加密连接 · 每台服务器独立登录</p></form><footer className="login-footer">AI、终端与文件，随时掌握。</footer></div>;
}
function JobsPage({ jobs, refresh, toast, openOutputs, target, clearTarget, live }: { live: boolean; target?: string; clearTarget: () => void; jobs: Job[]; refresh: (quiet?: boolean) => Promise<void>; toast: (s: string) => void; openOutputs: () => void }) {
  const { roots } = useFileModules();
  const [editing, setEditing] = useState<Job>(), [deleting, setDeleting] = useState(false);
  const [filter, setFilter] = useState('all'), [selected, setSelected] = useState<Job>(), [log, setLog] = useState(''), [create, setCreate] = useState(false), [title, setTitle] = useState(''), [command, setCommand] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { if (!target) return; const job = jobs.find(job => job.id === target); if (job) { setSelected(job); setLog(''); } else toast('任务已移除或过期'); clearTarget(); }, [target, jobs]);
  const selectedStatus = jobs.find(job => job.id === selected?.id)?.status ?? selected?.status;
  // Logs stream while a job is active; a finished job's log is read once more when its status changes.
  useEffect(() => { if (!selected) return; let active = true; const load = () => void api<{ log: string }>(`/api/jobs/${selected.id}/log`).then(v => { if (active) setLog(same(v.log)); }).catch(e => toast(String(e))); load(); const t = ['running', 'queued', 'cancelling'].includes(selectedStatus ?? '') ? setInterval(load, 2000) : undefined; return () => { active = false; clearInterval(t); }; }, [selected?.id, selectedStatus]);
  useEffect(() => { if (live) return; const t = setInterval(() => { if (document.visibilityState !== 'hidden') void refresh(true); }, 4000); return () => clearInterval(t); }, [refresh, live]);
  async function submit() {
    if (editing) {
      setBusy(true);
      try { const value = await api<Job>('/api/jobs/' + editing.id, { method: 'PUT', body: JSON.stringify({ title, ...(editing.status === 'queued' ? { command } : {}) }) }); setSelected(value); setCreate(false); setEditing(undefined); await refresh(); toast('任务已更新'); } catch(e) { toast(String(e)); } finally { setBusy(false); }
      return;
    }
    setBusy(true); try { await post('/api/jobs', { title, command, cwd: { root: roots.find(root => root.id === 'project')?.id ?? roots[0]?.id, path: '' } }); setCreate(false); setTitle(''); setCommand(''); await refresh(); toast('任务已加入队列'); } catch(e) { toast(String(e)); } finally { setBusy(false); }
  }
  const visible = jobs.filter(j => filter === 'all' || (filter === 'active' ? ['running', 'queued', 'cancelling'].includes(j.status) : !['running', 'queued', 'cancelling'].includes(j.status)));
  const currentJob = selected ? jobs.find(job => job.id === selected.id) ?? selected : undefined;
  const create_ = () => { setEditing(undefined); setTitle(''); setCommand(''); setCreate(true); };
  const when = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return <div className="jobs-page"><header className="page-title"><h1>任务</h1><button className="icon-button" aria-label="查看输出目录" onClick={openOutputs}><FolderOpen size={20}/></button><button className="icon-button" aria-label="新建任务" onClick={create_}><Plus size={22}/></button></header>
    {jobs.length > 0 && <div className="segmented" role="group" aria-label="任务筛选">{[['all', '全部'], ['active', '进行中'], ['done', '已完成']].map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>}
    {visible.length ? <div className="group job-list">{visible.map(job => <button className="row job-card" key={job.id} onClick={() => { setSelected(job); setLog(''); }}><i className={'job-status-icon ' + job.status}>{job.status === 'running' || job.status === 'cancelling' ? <LoaderCircle className="spin" size={18}/> : job.status === 'succeeded' ? <Check size={18}/> : job.status === 'queued' ? <Clock3 size={18}/> : <Square size={14}/>}</i><span><strong>{job.title}</strong><small>{statusNames[job.status]} · {when(job.createdAt)}</small></span><ChevronRight size={17}/></button>)}</div> : <div className="empty jobs-empty"><p>{jobs.length ? '没有符合条件的任务' : '还没有任务'}</p>{!jobs.length && <button className="primary" onClick={create_}><Plus size={18}/>新建任务</button>}</div>}
    {create && <Sheet title={editing ? '编辑任务' : '新建任务'} close={() => { if (!busy) { setCreate(false); setEditing(undefined); } }}><label className="field">任务名称<input value={title} onChange={e => setTitle(e.target.value)}/></label><label className="field">执行命令<textarea aria-label="执行命令" readOnly={!!editing && editing.status !== 'queued'} value={command} onChange={e => setCommand(e.target.value)} rows={5}/></label><button className="primary full" disabled={!title.trim() || !command.trim() || busy} onClick={() => void submit()}>{editing ? '保存修改' : '加入队列'}</button></Sheet>}
    {deleting && selected && <Sheet title="删除任务" close={() => { if (!busy) setDeleting(false); }}><p className="delete-explanation">「{currentJob?.title}」的记录和日志会删除，输出文件保留。</p><div className="interaction-actions"><button disabled={busy} onClick={() => setDeleting(false)}>保留任务</button><button disabled={busy} className="primary danger" onClick={async () => { setBusy(true); try { await api('/api/jobs/' + selected.id, { method: 'DELETE' }); setDeleting(false); setSelected(undefined); await refresh(); toast('任务已删除'); } catch(e) { toast(String(e)); } finally { setBusy(false); } }}>确认删除</button></div></Sheet>}
    {selected && !create && !deleting && <Sheet title={currentJob?.title ?? selected.title} close={() => setSelected(undefined)}><p className="job-detail-meta">{statusNames[currentJob!.status]} · {when(currentJob!.createdAt)}</p><pre className="job-command">$ {selected.command}</pre><pre className="job-log">{log || '等待任务输出…'}</pre>
      {['running', 'queued'].includes(currentJob!.status) && <button className="secondary full danger-text" onClick={async () => { try { await post(`/api/jobs/${selected.id}/cancel`, {}); await refresh(); } catch(e) { toast(String(e)); } }}><Square size={14}/>取消任务</button>}
      <div className="group"><button className="row" onClick={openOutputs}><FolderOpen size={20}/><span>查看输出</span></button><button className="row" onClick={() => { const job = currentJob!; setEditing(undefined); setTitle(job.title + ' · 副本'); setCommand(job.command); setCreate(true); }}><Copy size={20}/><span>复制为新任务</span></button><button className="row" onClick={() => { const job = currentJob!; setEditing(job); setTitle(job.title); setCommand(job.command); setCreate(true); }}><Pencil size={20}/><span>编辑任务</span></button><button className="row danger-text" disabled={['running', 'cancelling'].includes(currentJob!.status)} onClick={() => setDeleting(true)}><Trash2 size={20}/><span>删除任务</span></button></div></Sheet>}
  </div>;
}
