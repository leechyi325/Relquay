import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Folder, FolderOpen, LoaderCircle, Pencil, SlidersHorizontal, Trash2 } from 'lucide-react';
import { api, cloud, params, post } from './api';
import { Sheet } from './Files';
import { useRootNames } from './file-roots';
import { lastStart, rememberStart } from './last-start';
import type { Conversation, ConversationCreate, FileEntry, FileLocation, Provider } from '../shared/protocol';

export function NewSession({ provider, setProvider, initialCwd, created, close }: { provider: Provider; setProvider: (value: Provider) => void; initialCwd: FileLocation; created: (value: Conversation) => void; close: () => void }) {
  const rootNames = useRootNames();
  const [cwd, setCwd] = useState<FileLocation>(() => { const value = lastStart().cwd ?? initialCwd; return rootNames[value.root] ? value : { root: Object.keys(rootNames)[0] ?? 'project', path: '' }; });
  const [name, setName] = useState('默认项目'), [title, setTitle] = useState(''), [createDirectory, setCreateDirectory] = useState(false), [picker, setPicker] = useState(false), [more, setMore] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [directories, setDirectories] = useState<{ id: string; path: string }[]>([]);
  const [projects, setProjects] = useState<{ fullPath: string; displayName: string }[]>([]), [loaded, setLoaded] = useState(false);
  const editedName = useRef(false);
  const submitting = useRef(false);
  useEffect(() => { let live = true; void Promise.all([api<{ id: string; path: string }[]>('/api/roots'), cloud<{ fullPath: string; displayName: string }[]>('/projects?skipSync=1')]).then(([roots, known]) => { if (live) { setDirectories(roots); setProjects(known); setLoaded(true); } }).catch(e => { if (live) setError(e.message); }); return () => { live = false; }; }, []);
  const base = directories.find(value => value.id === cwd.root)?.path ?? rootNames[cwd.root];
  const directory = [base, cwd.path].filter(Boolean).join('/');
  const folder = directory?.split('/').filter(Boolean).at(-1) ?? rootNames[cwd.root];
  useEffect(() => { if (!editedName.current && !createDirectory && loaded) setName(projects.find(project => project.fullPath === directory)?.displayName ?? (cwd.path.split('/').filter(Boolean).at(-1) || '默认项目')); }, [directory, loaded, projects, createDirectory]);
  async function submit() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true); setError('');
    const body: ConversationCreate = { provider, projectName: name, title, cwd, createDirectory };
    try { const value = await post<Conversation>('/api/conversations', body); if (!createDirectory) rememberStart(provider, cwd); created(value); }
    catch(e) { setError(e instanceof Error ? e.message : String(e)); } finally { submitting.current = false; setBusy(false); }
  }
  return <Sheet title="新建会话" close={busy ? () => {} : close}>
    <div className="segmented" role="group" aria-label="代理">{(['claude', 'codex'] as const).map(id => <button key={id} aria-pressed={provider === id} disabled={busy} onClick={() => setProvider(id)}>{id === 'claude' ? 'Claude Code' : 'Codex'}</button>)}</div>
    <div className="group">
      <button className="row directory-button" aria-label="选择项目目录" disabled={busy} onClick={() => setPicker(true)}><FolderOpen size={20}/><span>{createDirectory ? name.trim() || '项目名称' : folder}<small>{createDirectory ? directory + '/' + (name.trim() || '项目名称') : directory}</small></span><ChevronRight size={17}/></button>
      <button className="row more-options" aria-expanded={more} onClick={() => setMore(!more)}><SlidersHorizontal size={20}/><span>更多</span><ChevronDown size={17}/></button>
    </div>
    {more && <div className="more-fields">
      <label className="field">项目名称<input value={name} maxLength={100} disabled={busy} onChange={e => { editedName.current = true; setName(e.target.value); }}/></label>
      <label className="field">会话名称<input value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder="可留空"/></label>
      <label className="check-row"><span>在所选目录下新建项目文件夹</span><input type="checkbox" checked={createDirectory} disabled={busy} onChange={e => setCreateDirectory(e.target.checked)}/></label>
    </div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    <button className="primary full" disabled={busy || !name.trim() || !loaded} onClick={() => void submit()}>{busy && <LoaderCircle className="spin" size={17}/>}{busy ? '正在创建…' : '创建会话'}</button>
    {picker && <DirectoryPicker value={cwd} choose={value => { setCwd(value); setPicker(false); }} close={() => setPicker(false)}/>}
  </Sheet>;
}

function DirectoryPicker({ value, choose, close }: { value: FileLocation; choose: (value: FileLocation) => void; close: () => void }) {
  const rootNames = useRootNames();
  const [current, setCurrent] = useState(value), [entries, setEntries] = useState<FileEntry[]>([]), [error, setError] = useState(''), [loading, setLoading] = useState(false);
  useEffect(() => {
    let live = true; setLoading(true); setError('');
    void api<FileEntry[]>('/api/files?' + params(current)).then(values => { if (live) setEntries(values.filter(entry => entry.directory)); }).catch(e => { if (live) setError(e.message); }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [current.root, current.path]);
  return <Sheet title="选择服务器目录" close={close}>
    <div className="chip-tabs">{Object.entries(rootNames).map(([id, label]) => <button className={id === current.root ? 'active' : ''} key={id} onClick={() => setCurrent({ root: id as FileLocation['root'], path: '' })}>{label}</button>)}</div>
    <p className="directory-current">{rootNames[current.root]} / {current.path || '根目录'}</p>
    {current.path && <button className="parent-folder" onClick={() => setCurrent({ ...current, path: current.path.split('/').slice(0, -1).join('/') })}><ArrowLeft size={16}/>上一级目录</button>}
    <div className="group directory-list">{error ? <div className="error-banner">{error}</div> : loading ? <div className="empty"><LoaderCircle className="spin"/></div> : entries.length ? entries.map(entry => <button key={entry.path} onClick={() => setCurrent({ root: entry.root, path: entry.path })}><Folder size={20}/><span>{entry.name}</span><ChevronRight size={16}/></button>) : <p className="empty-line">没有子文件夹</p>}</div>
    <button className="primary full" disabled={loading || !!error} onClick={() => choose(current)}>使用此目录</button>
  </Sheet>;
}

export function SessionActions({ conversation, updated, deleted, close }: { conversation: Conversation; updated: (value: Conversation) => void; deleted: () => void; close: () => void }) {
  const [editing, setEditing] = useState(false), [title, setTitle] = useState(conversation.sessionTitle);
  const [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function remove() {
    setBusy(true); setError('');
    try { await api('/api/conversations/' + encodeURIComponent(conversation.sessionId), { method: 'DELETE' }); deleted(); }
    catch(e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  async function rename() {
    setBusy(true); setError('');
    try { updated(await api<Conversation>('/api/conversations/' + encodeURIComponent(conversation.sessionId), { method: 'PUT', body: JSON.stringify({ title }) })); }
    catch(e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }
  return <Sheet title={editing ? '重命名会话' : confirm ? '确认删除会话' : '会话操作'} close={busy ? () => {} : close}>
    <p className="sheet-subject">{conversation.sessionTitle}</p>
    {editing ? <form onSubmit={e => { e.preventDefault(); void rename(); }}><label className="field">会话名称<input aria-label="会话名称" value={title} maxLength={200} disabled={busy} onChange={e => setTitle(e.target.value)}/></label>{error && <div className="error-banner" role="alert">{error}</div>}<div className="interaction-actions"><button type="button" disabled={busy} onClick={() => setEditing(false)}>取消</button><button className="primary" disabled={busy || !title.trim()}>{busy ? '正在保存…' : '保存名称'}</button></div></form> : confirm ? <><p className="delete-explanation">对话记录会删除，项目文件保留。</p>{error && <div className="error-banner" role="alert">{error}</div>}<div className="session-confirm-actions"><button disabled={busy} onClick={() => setConfirm(false)}>取消</button><button className="primary danger-action" disabled={busy} onClick={() => void remove()}>{busy ? <LoaderCircle className="spin" size={17}/> : <Trash2 size={17}/>}确认删除</button></div></> : <div className="group"><button className="row" onClick={() => { setError(''); setEditing(true); }}><Pencil size={20}/><span>重命名会话</span></button><button className="row danger-text" onClick={() => setConfirm(true)}><Trash2 size={20}/><span>删除会话</span></button></div>}
  </Sheet>;
}

export function useConversationPath(conversation: Conversation) {
  const [directory, setDirectory] = useState(conversation.projectPath ?? '');
  useEffect(() => { let live = true; void api<Conversation>(`/api/conversations/${conversation.sessionId}`).then(value => { if (live) setDirectory(value.projectPath ?? conversation.projectPath ?? ''); }).catch(() => {}); return () => { live = false; }; }, [conversation.sessionId]);
  return directory;
}
