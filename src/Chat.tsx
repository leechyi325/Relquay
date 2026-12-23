import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeft, ArrowUp, Check, ChevronDown, ChevronRight, Clock3, File, ListOrdered, ListPlus, LoaderCircle, Play, MoreHorizontal, Paperclip, Pencil, Server, ShieldCheck, ShieldOff, Sparkles, Square, SquareSlash, SquareTerminal, Upload, X } from 'lucide-react';
import { ChatMarkdown, CopyButton, type OpenPath } from './ChatMarkdown';
import { TurnSheet } from './Turns';
import { toolPaths } from './file-links';
import { presentEvents } from '../shared/chat-presentation';
import { foldProcess, isFold, type Fold } from '../shared/fold';
import { api, origin, post } from './api';
import { useChat } from './useChat';
import { readDraft, writeDraft } from './drafts';
import { FileViewer, Sheet, bytes } from './Files';
import { useConversationPath } from './Sessions';
import { ContextRing } from './Context';
import { windowText } from '../shared/context';
import { Interactions } from './Interactions';
import { ServerFilePicker } from './ChatFiles';
import { QuickCommands, useCommands } from './QuickCommands';
import { searchCommands, triggerOf, type CommandEntry } from '../shared/commands';
import type { AgentModel, ChatAttachment, ChatEvent, Conversation, FileEntry, FileLocation } from '../shared/protocol';
const names = { claude: 'Claude Code', codex: 'Codex' };
const permissionLabels = {
  default: { name: '每次询问', short: '', detail: () => '命令和文件修改都先问你' },
  acceptEdits: { name: '自动批准编辑', short: '免批准', detail: (provider: string) => provider === 'codex' ? '不询问，限工作区沙箱' : '改文件自动通过，其余仍问' },
  bypassPermissions: { name: '完全免审批', short: '免审批', detail: (provider: string) => provider === 'codex' ? '无沙箱，可访问整台服务器' : '可直接执行任何命令' }
};
const effortNames: Record<string, string> = { none: '无', minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', ultracode: 'Ultracode' };
export function Chat({ conversation, attention, back, reference, clearReference, toast, manage, openFolder }: { conversation: Conversation; attention?: ReactNode; back: () => void; reference?: FileEntry; clearReference: () => void; toast: (s: string) => void; manage: () => void; openFolder: (location: FileLocation) => void }) {
  const projectPath = useConversationPath(conversation), chat = useChat(conversation.sessionId, conversation.provider);
  const key = 'roamdeck.model:' + origin + ':' + conversation.sessionId;
  const [foldWork, setFoldWork] = useState(() => { try { return localStorage.getItem('relquay.fold') !== 'off'; } catch { return true; } }), [draft, setDraft] = useState(() => readDraft(origin, conversation.sessionId)), [details, setDetails] = useState(false), [pick, setPick] = useState<{ model: string; effort: string }>(), [model, setModel] = useState(''), [effort, setEffort] = useState(''), [models, setModels] = useState<AgentModel[]>([]), [modelError, setModelError] = useState(''), [configuration, setConfiguration] = useState(false), [filesMenu, setFilesMenu] = useState(false), [serverFiles, setServerFiles] = useState(false), [attachments, setAttachments] = useState<ChatAttachment[]>([]), [uploading, setUploading] = useState('');
  const upload = useRef<HTMLInputElement>(null), abort = useRef<AbortController>(null), bottom = useRef<HTMLDivElement>(null), scroll = useRef<HTMLDivElement>(null), pinned = useRef(true), lastSent = useRef<{ draft: string; attachments: typeof attachments }>(undefined);
  const selected = models.find(item => item.id === model) ?? models.find(item => item.isDefault);
  const modeKey = 'relquay-permission-' + conversation.provider, [permission, setPermission] = useState<'default' | 'acceptEdits' | 'bypassPermissions'>(() => { const value = localStorage.getItem(modeKey); return value === 'acceptEdits' || value === 'bypassPermissions' ? value : 'default'; }), [permissionSheet, setPermissionSheet] = useState(false);
  const [quick, setQuick] = useState(false), [viewing, setViewing] = useState<{ entry: FileEntry; line?: number }>();
  const base = useRef(projectPath); base.current = projectPath;
  const [turnsOpen, setTurnsOpen] = useState(false), [away, setAway] = useState(false), prepended = useRef<{ height: number; top: number }>(undefined);
  // The list is anchored by hand: the browser's own scroll anchoring would shift it a second time.
  useLayoutEffect(() => {
    const node = scroll.current, before = prepended.current;
    if (!node || !before || chat.loadingHistory) return;
    prepended.current = undefined; node.scrollTo({ top: before.top + node.scrollHeight - before.height, behavior: 'instant' });
  }, [chat.events, chat.loadingHistory]);
  function loadOlder() { const node = scroll.current; if (node) prepended.current = { height: node.scrollHeight, top: node.scrollTop }; pinned.current = false; void chat.loadEarlier(); }
  const jumpTo = useCallback((key: string) => {
    const node = scroll.current, target = node?.querySelector<HTMLElement>(`[data-turn="${CSS.escape(key)}"]`);
    if (!node || !target) return;
    pinned.current = false; node.scrollTo({ top: node.scrollTop + target.getBoundingClientRect().top - node.getBoundingClientRect().top - 12, behavior: 'instant' });
    target.classList.remove('turn-flash'); void target.offsetWidth; target.classList.add('turn-flash'); setTimeout(() => target.classList.remove('turn-flash'), 1800);
  }, []);
  function toLatest() { const node = scroll.current; pinned.current = true; setAway(false); node?.scrollTo({ top: node.scrollHeight, behavior: 'instant' }); }
  // Paths in replies are relative to the session folder; the server maps them onto a bound file module.
  const openPath = useCallback<OpenPath>((path, line) => {
    void post<FileEntry>('/api/files/locate', { path, ...(base.current ? { base: base.current } : {}) }).then(entry => { if (entry.directory) openFolder(entry); else setViewing({ entry, line }); }).catch(e => toast(e instanceof Error ? e.message : String(e)));
  }, [openFolder, toast]);
  const { commands: allCommands, instant: instantCommands, loading: loadingCommands, failed: commandsFailed, reload: reloadCommands } = useCommands(conversation), composer = useRef<HTMLTextAreaElement>(null);
  const slash = /^([/$])([\w.:-]*)$/.exec(draft), suggestions = slash ? searchCommands(allCommands.filter(item => triggerOf(item) === slash[1]), slash[2], 6, 2) : [];
  function fill(text: string) { setDraft(text); requestAnimationFrame(() => { const node = composer.current; if (node) { node.focus(); node.setSelectionRange(text.length, text.length); } }); }
  function pickCommand(item: CommandEntry, direct: boolean) { setQuick(false); const mark = triggerOf(item); if (direct) send(mark + item.name); else fill(mark + item.name + ' '); }
  // 面板里先选、按“确定”才生效；服务端按会话记住，换设备或重新打开都保持。
  function choose(nextModel: string, nextEffort: string) { setPick({ model: nextModel, effort: nextEffort }); }
  function confirmPick() { if (!pick) return; setModel(pick.model); setEffort(pick.effort); remember(pick.model, pick.effort); setPick(undefined); setConfiguration(false); }
  // 换模型后窗口大小可能不同，保存完成再让圆环重新读取。
  const [picked, setPicked] = useState(0);
  function remember(nextModel: string, nextEffort: string) {
    try { localStorage.setItem(key, JSON.stringify({ model: nextModel, effort: nextEffort })); } catch { /* 仅作本机缓存 */ }
    void api(`/api/conversations/${encodeURIComponent(conversation.sessionId)}/prefs`, { method: 'PUT', body: JSON.stringify({ model: nextModel, effort: nextEffort }) }).then(() => setPicked(value => value + 1)).catch(() => {});
  }
  const [windows, setWindows] = useState<Record<string, number>>({});
  useEffect(() => { let live = true; void api<{ windows: Record<string, number> }>(`/api/agents/${conversation.provider}/model-windows`).then(data => { if (live) setWindows(data.windows); }).catch(() => {}); return () => { live = false; }; }, [conversation.provider]);
  async function loadModels() { try { const data = await api<{ models: AgentModel[] }>(`/api/agents/${conversation.provider}/models`); setModels(data.models); setModelError(''); } catch(e) { setModelError(String(e)); } }
  useEffect(() => {
    let live = true;
    const local = () => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as { model?: string; effort?: string } | null; } catch { return null; } };
    void Promise.all([api<{ models: AgentModel[] }>(`/api/agents/${conversation.provider}/models`), api<{ model: string; effort: string } | null>(`/api/conversations/${encodeURIComponent(conversation.sessionId)}/prefs`).catch(() => null)]).then(([data, remote]) => {
      if (!live) return;
      setModels(data.models); setModelError('');
      const saved = remote ?? local() ?? {}, chosen = saved.model ? data.models.find(item => item.id === saved.model) : data.models.find(item => item.isDefault) ?? data.models[0];
      if (saved.model && !chosen) return;
      setModel(saved.model || ''); setEffort(chosen?.efforts.includes(saved.effort ?? '') ? saved.effort ?? '' : '');
    }).catch(e => { if (live) setModelError(String(e)); });
    return () => { live = false; abort.current?.abort(); };
  }, [conversation.provider, conversation.sessionId, key]);
  const draftNow = useRef(draft); draftNow.current = draft;
  useEffect(() => { const timer = setTimeout(() => writeDraft(origin, conversation.sessionId, draft), 400); return () => clearTimeout(timer); }, [draft, conversation.sessionId]);
  useEffect(() => () => writeDraft(origin, conversation.sessionId, draftNow.current), [conversation.sessionId]);
  useEffect(() => { if (chat.error?.startsWith('消息未发送') && lastSent.current) { const sent = lastSent.current; lastSent.current = undefined; setDraft(value => value || sent.draft); setAttachments(value => value.length ? value : sent.attachments); } }, [chat.error]);
  // Follow new output by moving only the message list, instantly: smooth scrolling restarts on every streamed
  // fragment and scrollIntoView can also shift the whole page in the Android WebView.
  useLayoutEffect(() => { const node = scroll.current; if (pinned.current && node) node.scrollTo({ top: node.scrollHeight, behavior: 'instant' }); }, [chat.events, chat.processing, chat.permissions.length, chat.error]);
  function addFiles(files: ChatAttachment[]) { setAttachments(current => { const combined = [...current, ...files.filter(file => !current.some(item => item.id === file.id))]; if (combined.length > 10) toast('每条消息最多添加 10 个附件'); return combined.slice(0, 10); }); }
  useEffect(() => { if (reference) { addFiles([{ id: reference.root + ':' + reference.path, name: reference.name, size: reference.size, mime: reference.mime, reference: { root: reference.root, path: reference.path }, source: 'server' }]); clearReference(); } }, [reference]);
  async function uploadFiles(files: FileList | null) {
    if (!files?.length) return;
    const controller = new AbortController(); abort.current = controller;
    try {
      const list = Array.from(files); if (list.length + attachments.length > 10) throw new Error('每条消息最多添加 10 个附件');
      for (const file of list) {
        if (file.size > 512 * 1024 * 1024) throw new Error(file.name + ' 超过 512MB');
        setUploading(file.name); const body = new FormData(); body.append('file', file);
        const timeout = AbortSignal.timeout(600000), signal = AbortSignal.any([controller.signal, timeout]);
        const attachment = await api<ChatAttachment>('/api/chat/attachments', { method: 'POST', body, signal });
        if (!controller.signal.aborted) addFiles([attachment]);
      }
    } catch(e) { toast(controller.signal.aborted ? '已取消上传，已完成的附件会保留' : String(e)); }
    finally { setUploading(''); if (upload.current) upload.current.value = ''; }
  }
  const [queueing, setQueueing] = useState(false);
  const queuePath = `/api/conversations/${encodeURIComponent(conversation.sessionId)}/queue`;
  // While the agent works, the next message waits on the server and is sent when this turn completes normally.
  async function queueMessage() {
    if ((!draft.trim() && !attachments.length) || uploading || queueing) return;
    setQueueing(true);
    try {
      await post(queuePath, { content: draft.trim() || '请查看所附文件。', options: { permissionMode: permission, ...(model ? { model } : {}), ...(effort ? { effort } : {}), attachments: attachments.map(file => file.reference) }, attachments: attachments.map(({ name, size, mime }) => ({ name, size, mime })) });
      localStorage.setItem(key, JSON.stringify({ model, effort })); setDraft(''); setAttachments([]); toast('已排队，本轮完成后自动发送');
    } catch(e) { toast(e instanceof Error ? e.message : String(e)); }
    finally { setQueueing(false); }
  }
  async function unqueue(id: string) { try { await api(queuePath + '/' + encodeURIComponent(id), { method: 'DELETE' }); } catch(e) { toast(e instanceof Error ? e.message : String(e)); } }
  async function resumeQueue() { try { await post(queuePath + '/resume', {}); } catch(e) { toast(e instanceof Error ? e.message : String(e)); } }
  function send(command?: string) {
    if (command !== undefined) {
      if (chat.processing) { toast('AI 正在工作，请等待完成或先停止'); return; }
      if (!chat.connected) { toast('正在重连，稍后再试'); return; }
      try { chat.message(command, { permissionMode: permission, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }, []); pinned.current = true; } catch(e) { toast(String(e)); }
      return;
    }
    if ((!draft.trim() && !attachments.length) || uploading) return;
    try { chat.message(draft.trim() || '请查看所附文件。', { permissionMode: permission, ...(model ? { model } : {}), ...(effort ? { effort } : {}), attachments: attachments.map(file => file.reference) }, attachments); localStorage.setItem(key, JSON.stringify({ model, effort })); lastSent.current = { draft, attachments }; setDraft(''); setAttachments([]); pinned.current = true; }
    catch(e) { toast(String(e)); }
  }
  const messages = presentEvents(chat.events);
  // Default view: question → answer, with the thinking and tool work gathered into one fold per question.
  const entries: (ChatEvent | ChatEvent[] | Fold)[] = foldWork ? foldProcess(messages, chat.processing) : groupTools(messages);
  const lastFold = entries.findLastIndex(entry => isFold(entry)), lastUser = entries.findLastIndex(entry => !Array.isArray(entry) && !isFold(entry) && entry.kind === 'text' && entry.role === 'user');
  const failure =  chat.events.findLast(event => event.kind === 'interaction_error');
  // 代理每次报告用量或回合结束时，标题栏的上下文与用量入口跟着刷新。
  const usageEvents = chat.events.filter(event => event.kind === 'complete' || event.kind === 'token_usage' || event.tokenBudget).length;
  // 副标题平时显示项目名；只有状态值得注意时才换成状态。
  const state = !chat.ready ? '正在连接' : !chat.connected && chat.reconnecting ? '正在重连' : chat.permissions.length ? '等待你的回应' : chat.processing ? '正在工作' : '';
  return <div className="chat-page"><div className="chat-heading"><button className="icon-button" aria-label="返回工作台" onClick={back}><ArrowLeft size={22}/></button><div className="chat-title"><h2>{conversation.sessionTitle}</h2><p><span>{names[conversation.provider]}</span><span role="status" className={state ? 'chat-state' : undefined}>{state || conversation.projectDisplayName}</span></p></div>{attention}{messages.some(event => event.kind === 'text' && event.role === 'user') && <button className="icon-button" aria-label="问答目录" onClick={() => setTurnsOpen(true)}><ListOrdered size={20}/></button>}<ContextRing sessionId={conversation.sessionId} provider={conversation.provider} changed={usageEvents + picked}/><button className="icon-button" aria-label="会话信息" onClick={() => setDetails(true)}><MoreHorizontal size={22}/></button></div>
    {chat.syncing && messages.length > 0 && <div className="sync-note" role="status"><span><LoaderCircle size={13} className="spin"/>正在同步最新消息…</span></div>}
    <div className="chat-scroll" ref={scroll} onScroll={() => { const node = scroll.current; if (!node) return; const gap = node.scrollHeight - node.scrollTop - node.clientHeight; pinned.current = gap < 100; const far = gap > 700; setAway(previous => previous === far ? previous : far); }}>
      {chat.hasMore && <button className="history-more" disabled={chat.loadingHistory} onClick={loadOlder}>{chat.loadingHistory ? '正在读取…' : '加载更早的消息'}</button>}
      {!messages.length && chat.syncing && <div className="chat-loading" role="status"><LoaderCircle size={22} className="spin"/><span>正在读取会话…</span></div>}
      {!messages.length && !chat.syncing && <div className="chat-welcome" aria-label={'新的 ' + names[conversation.provider] + ' 会话'}><div className={'welcome-symbol ' + conversation.provider}>{conversation.provider === 'claude' ? '✳' : '⌘'}</div></div>}
      {entries.map((entry, index) => isFold(entry) ? <ProcessFold key={'fold:' + entry.key} fold={entry} live={chat.processing && index === lastFold && lastFold > lastUser} openPath={openPath}/> : Array.isArray(entry) ? <ToolGroup key={rowKey(entry[0], 'g' + index)} events={entry} openPath={openPath}/> : <Message key={rowKey(entry, index)} message={entry} openPath={openPath}/>)}
      {chat.processing && !chat.permissions.length && <div className="working-state"><span className="thinking-dots"><i/><i/><i/></span><span>正在处理</span></div>}
      {chat.error && <div className="error-banner">{chat.error}</div>}<div ref={bottom}/>
    </div>
    {away && <div className="jump-latest"><button aria-label="回到最新消息" onClick={toLatest}><ArrowDown size={16}/>最新</button></div>}
    <Interactions permissions={chat.permissions} connected={chat.connected} send={chat.send} toast={toast} failure={failure}/>
    <div className="composer-wrap"><div className="attachment-chips">{attachments.map(file => <div className="attachment-chip" key={file.id}><span>{file.source === 'phone' ? <Upload size={16}/> : <Server size={16}/>}</span><span><strong>{file.name}</strong><small>{file.source === 'phone' ? '手机已上传' : '服务器文件'} · {bytes(file.size)}</small></span><button className="icon-button" aria-label={'移除附件 ' + file.name} onClick={() => setAttachments(current => current.filter(item => item.id !== file.id))}><X size={15}/></button></div>)}</div>{uploading && <div className="uploading-state" role="status"><LoaderCircle size={16} className="spin"/><span>正在上传 {uploading}</span><button onClick={() => abort.current?.abort()}>取消上传</button></div>}
      {(chat.queue.items.length > 0 || chat.queue.paused) && <div className="message-queue" aria-label="排队消息">{chat.queue.paused && chat.queue.items.length > 0 && <div className="queue-paused"><span>{chat.queue.paused}</span><button onClick={() => void resumeQueue()}><Play size={13}/>继续发送</button></div>}{chat.queue.items.map((item, index) => <div className="queue-item" key={item.id}><Clock3 size={14}/><span><strong>{index === 0 && chat.queue.sending ? '正在发送' : `排队 ${index + 1}`}</strong>{item.content}{item.attachments.length > 0 && <small> · {item.attachments.length} 个附件</small>}</span><button className="icon-button" aria-label={'取消排队 ' + item.content.slice(0, 20)} onClick={() => void unqueue(item.id)}><X size={15}/></button></div>)}</div>}
      {suggestions.length > 0 && <div className="slash-menu" role="listbox" aria-label="命令">{suggestions.map(item => <button key={item.name} role="option" aria-selected="false" onClick={() => fill(triggerOf(item) + item.name + ' ')}><strong>{triggerOf(item)}{item.name}{item.hint ? ' ' + item.hint : ''}</strong><small>{item.description}</small></button>)}</div>}
      <div className="composer"><textarea ref={composer} aria-label="给 AI 的消息" placeholder="给 AI 发消息" value={draft} onChange={e => setDraft(e.target.value)} rows={1} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); if (chat.processing) void queueMessage(); else send(); } }}/><footer><button className="composer-attach" aria-label="添加对话附件" disabled={!!uploading || attachments.length >= 10} onClick={() => setFilesMenu(true)}><Paperclip size={20}/></button><button className="composer-attach" aria-label="快速命令" onClick={() => setQuick(true)}><SquareSlash size={20}/></button><button className="model-config-button" aria-label="模型与思考设置" onClick={() => { setPick(undefined); setConfiguration(true); }}><span>{model ? selected?.name ?? model : '默认模型'}{effort ? ' · ' + (effortNames[effort] ?? effort) : ''}</span><ChevronDown size={14}/></button><button className={'permission-button ' + permission} aria-label={'审批模式：' + permissionLabels[permission].name} onClick={() => setPermissionSheet(true)}>{permission === 'default' ? <ShieldCheck size={15}/> : <ShieldOff size={15}/>}{permission !== 'default' && <span>{permissionLabels[permission].short}</span>}</button>{chat.processing && (draft.trim() || attachments.length > 0) && <button className="send-button queue" aria-label="加入排队" title="本轮完成后自动发送" disabled={queueing || !!uploading} onClick={() => void queueMessage()}>{queueing ? <LoaderCircle size={17} className="spin"/> : <ListPlus size={18}/>}</button>}{chat.processing ? <button className="send-button stop" aria-label="停止 AI" onClick={() => { try { chat.send({ type: 'chat.abort', sessionId: conversation.sessionId }); } catch(e) { toast(String(e)); } }}><Square size={16} fill="currentColor"/></button> : <button className="send-button" aria-label="发送消息" disabled={(!draft.trim() && !attachments.length) || !chat.connected || !!uploading} onClick={() => send()}><ArrowUp size={21}/></button>}</footer></div><input ref={upload} hidden type="file" multiple onChange={e => void uploadFiles(e.target.files)}/>
    </div>
    {permissionSheet && <Sheet title="审批模式" close={() => setPermissionSheet(false)}><div className="group permission-choices">{(Object.keys(permissionLabels) as (keyof typeof permissionLabels)[]).map(id => <button key={id} aria-pressed={permission === id} className={'row ' + (permission === id ? 'selected ' : '') + id} onClick={() => { setPermission(id); localStorage.setItem(modeKey, id); setPermissionSheet(false); toast('审批模式：' + permissionLabels[id].name); }}><span><strong>{permissionLabels[id].name}</strong><small>{permissionLabels[id].detail(conversation.provider)}</small></span>{permission === id && <Check size={18}/>}</button>)}</div></Sheet>}
    {quick && <QuickCommands agent={names[conversation.provider]} commands={allCommands} instant={instantCommands} loading={loadingCommands} failed={commandsFailed} processing={chat.processing} reload={reloadCommands} pick={pickCommand} close={() => setQuick(false)}/>}
    {filesMenu && <Sheet title="添加对话文件" close={() => setFilesMenu(false)}><div className="group"><button className="row" onClick={() => { setFilesMenu(false); upload.current?.click(); }}><Upload size={20}/><span>从手机上传</span><ChevronRight size={17}/></button><button className="row" onClick={() => { setFilesMenu(false); setServerFiles(true); }}><Server size={20}/><span>选择服务器文件</span><ChevronRight size={17}/></button></div></Sheet>}
    {turnsOpen && <TurnSheet messages={messages} hasMore={chat.hasMore} loading={chat.loadingHistory} loadEarlier={loadOlder} jump={jumpTo} close={() => setTurnsOpen(false)}/>}
    {viewing && <FileViewer entry={viewing.entry} line={viewing.line} close={() => setViewing(undefined)} reference={() => { const { entry } = viewing; addFiles([{ id: entry.root + ':' + entry.path, name: entry.name, size: entry.size, mime: entry.mime, reference: { root: entry.root, path: entry.path }, source: 'server' }]); setViewing(undefined); toast('已添加为对话附件'); }} toast={toast} removed={() => setViewing(undefined)}/>}
    {serverFiles && <ServerFilePicker close={() => setServerFiles(false)} choose={files => { addFiles(files); setServerFiles(false); }}/>}
    {configuration && (() => {
      const shownModel = pick?.model ?? model, shownEffort = pick?.effort ?? effort, shown = models.find(item => item.id === shownModel) ?? models.find(item => item.isDefault), dirty = !!pick && (pick.model !== model || pick.effort !== effort);
      return <Sheet title="模型与思考程度" close={() => { setPick(undefined); setConfiguration(false); }}>{chat.processing && <p className="sheet-subject">运行中，暂不可修改</p>}{modelError && <div className="error-banner">{modelError}<button onClick={() => void loadModels()}>重新读取</button></div>}{!!shown?.efforts.length && <fieldset className="effort-choices" disabled={chat.processing}><legend>思考程度</legend><div className="segmented"><button type="button" aria-pressed={!shownEffort} onClick={() => choose(shownModel, '')}>默认</button>{shown.efforts.map(value => <button type="button" key={value} aria-pressed={shownEffort === value} onClick={() => choose(shownModel, value)}>{effortNames[value] ?? value}</button>)}</div></fieldset>}<fieldset className="model-choices" disabled={chat.processing}><legend>模型</legend><div className="group" role="group" aria-label="选择模型">{[{ id: '', name: '服务器默认', description: '' }, ...models].map(item => <button type="button" key={item.id} className={'row' + (shownModel === item.id ? ' selected' : '')} aria-pressed={shownModel === item.id} onClick={() => choose(item.id, '')}><span><strong>{item.name}</strong>{item.description && <small>{item.description}</small>}</span>{windows[item.id] && <span className="model-size" aria-label={'上下文窗口 ' + windowText(windows[item.id])}>{windowText(windows[item.id])}</span>}{shownModel === item.id && <Check size={18}/>}</button>)}</div></fieldset><div className="sheet-footer"><button className="primary full" disabled={chat.processing} onClick={dirty ? confirmPick : () => { setPick(undefined); setConfiguration(false); }}><Check size={17}/>确定</button></div></Sheet>;
    })()}
    {details && <Sheet title="会话信息" close={() => setDetails(false)}><div className="group"><button role="switch" aria-checked={foldWork} className="row switch-row" onClick={() => { const next = !foldWork; setFoldWork(next); try { localStorage.setItem('relquay.fold', next ? 'on' : 'off'); } catch { /* the choice just is not remembered */ } }}><Sparkles size={20}/><span>折叠思考与工具过程</span><i className="switch" aria-hidden="true"/></button><button className="row" onClick={() => { setDetails(false); manage(); }}><Pencil size={20}/><span>重命名 / 管理会话</span><ChevronRight size={17}/></button></div><dl className="group session-info"><div><dt>工作区</dt><dd>{projectPath || '读取目录…'}</dd></div><div><dt>会话 ID</dt><dd>{conversation.sessionId}</dd></div></dl></Sheet>}
  </div>;
}
const rowKey = (event: ChatEvent, fallback: string | number) => String(event.renderKey ?? event.id ?? fallback);
/** Rows are rebuilt from events on every update; compare what they show so unchanged rows skip rendering. */
function sameEvent(a: ChatEvent, b: ChatEvent) {
  return a === b || a.kind === b.kind && a.id === b.id && a.role === b.role && a.content === b.content && a.text === b.text && a.channel === b.channel && a.toolName === b.toolName && a.toolInput === b.toolInput && a.toolResult === b.toolResult && (Array.isArray(a.attachments) ? a.attachments.length : 0) === (Array.isArray(b.attachments) ? b.attachments.length : 0);
}
const isTool = (event: ChatEvent) => event.kind === 'tool_use' || event.kind === 'tool_result';
/** 连续的工具调用/结果合并成一组，避免长任务刷屏。 */
function groupTools(messages: ChatEvent[]): (ChatEvent | ChatEvent[])[] {
  const out: (ChatEvent | ChatEvent[])[] = [];
  for (const message of messages) {
    if (!isTool(message)) { out.push(message); continue; }
    const last = out.at(-1);
    if (Array.isArray(last)) last.push(message); else out.push([message]);
  }
  return out;
}
function toolSummary(event: ChatEvent) {
  const input = event.toolInput && typeof event.toolInput === 'object' ? event.toolInput as Record<string, unknown> : {};
  const text = [input.command, input.file_path, input.path, input.pattern, input.url, input.description].find(value => typeof value === 'string') as string | undefined;
  return (text ?? event.content ?? event.text ?? '').split('\n')[0].slice(0, 80);
}
// A collapsed tool call costs a summary line; its (possibly huge) body is only built once it is opened.
function Disclosure({ className, summary, body }: { className: string; summary: ReactNode; body: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <details className={className} onToggle={event => setOpen(event.currentTarget.open)}><summary>{summary}</summary>{open && body()}</details>;
}
function ToolFiles({ event, openPath }: { event: ChatEvent; openPath: OpenPath }) {
  const paths = event.kind === 'tool_use' ? toolPaths(event.toolInput) : [];
  return paths.length ? <div className="tool-files">{paths.map(path => <button key={path} type="button" className="file-link" onClick={() => openPath(path)}><File size={12}/>{path.split('/').filter(Boolean).at(-1) ?? path}</button>)}</div> : null;
}
const ToolGroup = memo(function ToolGroup({ events, openPath }: { events: ChatEvent[]; openPath: OpenPath }) {
  const calls = events.filter(event => event.kind === 'tool_use');
  if (events.length === 1) return <Message message={events[0]} openPath={openPath}/>;
  const names = [...new Set(calls.map(event => event.toolName ?? '工具'))].slice(0, 3).join('、');
  return <Disclosure className="tool-event tool-group" summary={<><span><SquareTerminal size={15}/></span>{calls.length || events.length} 次工具调用{names && ` · ${names}`}<ChevronDown size={14}/></>} body={() => <div className="tool-group-list">{events.map((event, index) => event.kind === 'tool_use'
    ? <Disclosure key={event.id ?? index} className="tool-row" summary={<><strong>{event.toolName ?? '工具调用'}</strong><span>{toolSummary(event)}</span></>} body={() => <><ToolFiles event={event} openPath={openPath}/><pre>{JSON.stringify(event.toolInput ?? event, null, 2)}</pre></>}/>
    : <Disclosure key={event.id ?? index} className="tool-row result" summary={<><strong>结果</strong><span>{toolSummary(event)}</span></>} body={() => <pre>{event.content ?? event.text ?? JSON.stringify(event.toolResult ?? event, null, 2)}</pre>}/>)}</div>}/>;
}, (a, b) => a.openPath === b.openPath && a.events.length === b.events.length && a.events.every((event, index) => sameEvent(event, b.events[index])));
const ProcessFold = memo(function ProcessFold({ fold, live, openPath }: { fold: Fold; live: boolean; openPath: OpenPath }) {
  const parts = [fold.thinking && `${fold.thinking} 段思考`, fold.tools && `${fold.tools} 次工具调用`, fold.notes && `${fold.notes} 条说明`].filter(Boolean).join(' · ');
  return <Disclosure className="tool-event process-fold" summary={<><span><Sparkles size={15}/></span><strong>{live ? '正在处理' : '思考过程'}</strong><small>{live && fold.latest ? fold.latest + ' · ' : ''}{parts}</small><ChevronDown size={14}/></>} body={() => <div className="process-body">{groupTools(fold.events).map((entry, index) => Array.isArray(entry) ? <ToolGroup key={rowKey(entry[0], 'g' + index)} events={entry} openPath={openPath}/> : <Message key={rowKey(entry, index)} message={entry} openPath={openPath}/>)}</div>}/>;
}, (a, b) => a.live === b.live && a.openPath === b.openPath && a.fold.latest === b.fold.latest && a.fold.events.length === b.fold.events.length && a.fold.events.every((event, index) => sameEvent(event, b.fold.events[index])));
const Message = memo(function Message({ message, openPath }: { message: ChatEvent; openPath: OpenPath }) {
  if (['text', 'stream_delta'].includes(message.kind)) return <article className={'message ' + (message.role === 'user' ? 'user-message' : 'assistant-message')} data-turn={message.role === 'user' ? String(message.renderKey ?? message.id ?? '') : undefined}><div className="message-head"><span className="message-author">{message.role === 'user' ? '你' : 'AI 助手'}</span><CopyButton className="msg-copy" plain label="复制消息" text={message.content ?? message.text ?? ''}/></div><ChatMarkdown content={message.content ?? message.text ?? ''} typed={message.role === 'user'} openPath={openPath}/>{Array.isArray(message.attachments) && <div className="message-attachments">{message.attachments.map((file, i) => <span key={i}><File size={13}/>{String(file.name ?? '附件')}</span>)}</div>}</article>;
  if (message.kind === 'thinking') return <details className="thinking-event"><summary><Sparkles size={16}/><strong>{message.channel === 'reasoning' ? '思考过程' : '思考摘要'}</strong><span>{(message.content ?? '').length.toLocaleString()} 字</span><ChevronDown size={15}/></summary><div className="thinking-content"><ChatMarkdown content={message.content ?? message.text ?? ''} openPath={openPath}/><p className="thinking-source">显示代理实际返回的思考内容</p></div></details>;
  const label = message.kind === 'tool_use' ? message.toolName ?? '工具调用' : message.kind === 'tool_result' ? '工具结果' : message.kind === 'error' ? '运行出错' : message.kind === 'status' ? '运行状态' : message.kind;
  return <Disclosure className={'tool-event ' + (message.kind === 'error' ? 'error-event' : '')} summary={<><span>{message.kind === 'thinking' ? <Sparkles size={15}/> : <SquareTerminal size={15}/>}</span>{label}<ChevronDown size={14}/></>} body={() => <><ToolFiles event={message} openPath={openPath}/><pre>{message.content ?? message.text ?? JSON.stringify(message.toolInput ?? message.toolResult ?? message, null, 2)}</pre></>}/>;
}, (a, b) => a.openPath === b.openPath && sameEvent(a.message, b.message));
