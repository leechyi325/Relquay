import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import crypto from 'node:crypto';
import { z } from 'zod';
import { WebSocket } from 'ws';
import { decodeEvent, type ChatEvent, type AgentModel, type Conversation } from '../shared/protocol.ts';
import { nativeImage, withFileReferences, type ResolvedAttachment } from './attachments.ts';
import { validateModel } from './models.ts';
import { HttpError } from './files.ts';
import { appVersion, productName } from '../shared/config.ts';
import { codexAccount, unavailableUsage, type AccountUsage } from '../shared/usage.ts';
import type { CodexSkill } from '../shared/commands.ts';
type SkillRecord = CodexSkill & { path: string };

type Session = { id: string; cwd: string; title?: string; projectDisplayName?: string; threadId?: string; turnId?: string; seq: number; processing: boolean; events: ChatEvent[] };
type Approval = { rpcId: string | number; sessionId: string; event: ChatEvent; questions?: boolean };
const rpcSchema = z.object({ id: z.union([z.string(), z.number()]).optional(), method: z.string().optional(), params: z.record(z.string(), z.unknown()).optional(), result: z.unknown().optional(), error: z.object({ message: z.string() }).passthrough().optional() });
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};

/** Local stdio only. CloudCLI remains the session catalog; this fills its exec adapter's approval gap. */
export class CodexBridge {
  sessions = new Map<string, Session>(); approvals = new Map<string, Approval>();
  private listeners = new Map<string, Set<WebSocket>>(); private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
  private child?: ChildProcessWithoutNullStreams; private starting?: Promise<void>; private requestId = 0; private loaded = new Set<string>();
  private modelCache?: { expires: number; data: AgentModel[] };
  private accountCache?: { expires: number; data: AccountUsage }; private accountLoading?: Promise<AccountUsage>;
  constructor(private directory: string, private command = 'codex', private args = ['app-server', '--listen', 'stdio://'], private onEvent: (event: ChatEvent) => void = () => {}) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, 'sessions.json');
    if (fs.existsSync(file)) {
      for (const metadata of JSON.parse(fs.readFileSync(file, 'utf8')) as Omit<Session, 'events'>[]) {
        const log = path.join(directory, metadata.id + '.jsonl');
        const events = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').flatMap(line => { try { const event = decodeEvent(JSON.parse(line)); return event ? [event] : []; } catch { return []; } }) : [];
        const session = { ...metadata, events, processing: false, turnId: undefined }; this.sessions.set(session.id, session);
        if (metadata.processing) this.emit(session, { kind: 'complete', success: false, aborted: true, content: '服务重启，上一轮已中断；可以继续此会话。' });
      }
    }
  }
  private persist() {
    const file = path.join(this.directory, 'sessions.json');
    fs.writeFileSync(file + '.tmp', JSON.stringify([...this.sessions.values()].map(({ events, ...metadata }) => metadata)), { mode: 0o600 }); fs.renameSync(file + '.tmp', file);
  }
  register(id: string, cwd: string, info?: { title: string; projectDisplayName: string }) {
    if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new HttpError(400, '无效会话编号');
    this.sessions.set(id, { id, cwd, ...info, processing: false, seq: 0, events: [] }); this.persist();
  }
  resolveId(id: string) { return this.has(id) ? id : [...this.sessions.values()].find(value => value.threadId === id)?.id ?? id; }
  info(id: string): Conversation | undefined {
    const session = this.sessions.get(this.resolveId(id));
    return session ? { sessionId: session.id, provider: 'codex', sessionTitle: session.title ?? 'Codex 会话', projectDisplayName: session.projectDisplayName ?? path.basename(session.cwd), projectPath: session.cwd, lastActivity: typeof session.events.at(-1)?.timestamp === 'string' ? String(session.events.at(-1)?.timestamp) : null } : undefined;
  }
  setInfo(id: string, title: string, projectDisplayName?: string) {
    const session = this.sessions.get(id); if (!session) throw new HttpError(404, '会话不存在');
    session.title = title; if (projectDisplayName) session.projectDisplayName = projectDisplayName; this.persist();
  }
  has(id: string) { return this.sessions.has(id); }
  busy(id: string) { return this.sessions.get(id)?.processing === true; }
  async archive(id: string) {
    const session = this.sessions.get(id); if (!session) return;
    if (session.processing) throw new HttpError(409, '会话正在运行，请先停止后再删除');
    if (session.threadId) { await this.start(); await this.request('thread/archive', { threadId: session.threadId }); this.loaded.delete(session.threadId); }
  }
  remove(id: string) {
    if (this.sessions.get(id)?.processing) throw new HttpError(409, '会话正在运行，请先停止后再删除');
    this.sessions.delete(id); this.listeners.delete(id);
    fs.rmSync(path.join(this.directory, id + '.jsonl'), { force: true }); this.persist();
  }
  history(id: string, limit = 100, offset = 0) {
    const s = this.sessions.get(id)!, end = Math.max(0, s.events.length - offset);
    let start = Math.max(0, end - limit);
    // One reasoning item can contain thousands of deltas. Start at a turn boundary
    // rather than presenting only its tail as if it were the complete thought.
    while (start > 0 && s.events[start].role !== 'user' && s.events[start - 1].kind !== 'complete') start--;
    return { messages: s.events.slice(start, end), total: s.events.length, hasMore: start > 0, offset, nextOffset: s.events.length - start };
  }
  private emit(session: Session, value: ChatEvent) {
    const event = { ...value, id: value.id ?? crypto.randomUUID(), sessionId: session.id, provider: 'codex', timestamp: new Date().toISOString(), seq: ++session.seq };
    session.events.push(event);
    fs.appendFileSync(path.join(this.directory, session.id + '.jsonl'), JSON.stringify(event) + '\n', { mode: 0o600 });
    this.onEvent(event);
    for (const ws of this.listeners.get(session.id) ?? []) if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(event));
    return event;
  }
  subscribe(id: string, ws: WebSocket, lastSeq: number) {
    const session = this.sessions.get(id); if (!session) return;
    if (!this.listeners.has(id)) this.listeners.set(id, new Set()); this.listeners.get(id)!.add(ws);
    ws.once('close', () => this.listeners.get(id)?.delete(ws));
    ws.send(JSON.stringify({ kind: 'chat_subscribed', sessionId: id, isProcessing: session.processing, lastSeq: session.seq, pendingPermissions: [...this.approvals.values()].filter(p => p.sessionId === id).map(p => p.event) }));
    for (const event of session.events) if ((event.seq ?? 0) > lastSeq) ws.send(JSON.stringify(event));
  }
  private write(value: unknown) { if (!this.child?.stdin.writable) throw new Error('Codex App Server 未启动'); this.child.stdin.write(JSON.stringify(value) + '\n'); }
  private request<T = unknown>(method: string, params: unknown, timeoutMs = 30000): Promise<T> {
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`Codex ${method} 超时`)); }, timeoutMs);
      this.pending.set(id, { resolve: value => resolve(value as T), reject, timer });
      try { this.write({ id, method, params }); } catch(e) { clearTimeout(timer); this.pending.delete(id); reject(e); }
    });
  }
  private async start() {
    if (this.starting) return this.starting;
    if (this.child) return;
    this.starting = (async () => {
      const child = spawn(this.command, this.args, { stdio: 'pipe', env: process.env }); this.child = child;
      const lines = createInterface({ input: child.stdout }); lines.on('line', line => { try { this.receive(JSON.parse(line)); } catch { /* CLI diagnostics are not protocol messages. */ } });
      const diagnostics = fs.createWriteStream(path.join(this.directory, 'app-server.log'), { flags: 'a', mode: 0o600 }); child.stderr.pipe(diagnostics);
      child.on('error', e => this.fail(e));
      child.on('close', () => { diagnostics.end(); lines.close(); if (this.child === child) { this.child = undefined; this.loaded.clear(); this.fail(new Error('Codex 服务已停止，当前轮次中断')); } });
      await this.request('initialize', { clientInfo: { name: 'roamdeck', title: productName, version: appVersion } });
      this.write({ method: 'initialized', params: {} });
    })();
    try { await this.starting; } finally { this.starting = undefined; }
  }
  private fail(error: Error) {
    for (const request of this.pending.values()) { clearTimeout(request.timer); request.reject(error); } this.pending.clear();
    for (const session of this.sessions.values()) if (session.processing) this.finish(session, false, error.message);
    this.approvals.clear();
  }
  private finish(session: Session, success: boolean, error?: string) {
    if (error) this.emit(session, { kind: 'error', content: error });
    session.processing = false; session.turnId = undefined;
    for (const [id, p] of this.approvals) if (p.sessionId === session.id) { this.approvals.delete(id); this.emit(session, { kind: 'permission_cancelled', requestId: id }); }
    this.emit(session, { kind: 'complete', success }); this.persist();
  }
  /** 启用第三方供应商时由外部给出模型目录。 */
  override?: () => Promise<AgentModel[] | undefined>;
  async models(): Promise<AgentModel[]> {
    const custom = await this.override?.(); if (custom) return custom;
    if (this.modelCache && this.modelCache.expires > Date.now()) return this.modelCache.data;
    await this.start();
    const data: AgentModel[] = []; let cursor: string | undefined;
    do {
      const result = await this.request<{ data: { id: string; model: string; displayName: string; hidden?: boolean; isDefault?: boolean; description?: string; defaultReasoningEffort?: string; supportedReasoningEfforts: { reasoningEffort: string }[]; inputModalities?: string[] }[]; nextCursor?: string | null }>('model/list', { limit: 100, ...(cursor ? { cursor } : {}) });
      data.push(...result.data.filter(item => !item.hidden).map(item => ({ id: item.model || item.id, name: item.displayName, description: item.description, efforts: item.supportedReasoningEfforts.map(e => e.reasoningEffort), defaultEffort: item.defaultReasoningEffort, isDefault: item.isDefault, images: !item.inputModalities || item.inputModalities.includes('image') })));
      cursor = result.nextCursor ?? undefined;
    } while (cursor && data.length < 1000);
    this.modelCache = { data, expires: Date.now() + 60000 }; return data;
  }
  /** 当前目录下 Codex 能用的 Skill（含用户级、仓库级、插件与系统内置）；列表展示时强制重新扫描，新装的立刻可见。 */
  async skills(cwd: string, reload = true): Promise<SkillRecord[]> {
    await this.start();
    const result = await this.request<{ data?: { skills?: SkillRecord[] }[] }>('skills/list', { cwds: [cwd], forceReload: reload }, 15000);
    return (result.data ?? []).flatMap(entry => entry.skills ?? []).filter(skill => skill && typeof skill.name === 'string' && typeof skill.path === 'string');
  }
  /** 文字里写了 `$名称` 时，同时带上结构化的 skill 项：服务器据此读取对应 SKILL.md，同名 Skill 也不会选错。读不到列表时只发文字，`$名称` 本身仍会被 Codex 识别。 */
  private async skillInputs(cwd: string, content: string) {
    const mentioned = new Set([...content.matchAll(/(?:^|[^\w$])\$([A-Za-z0-9][\w.:-]*)/g)].flatMap(match => [match[1], match[1].replace(/[.:-]+$/, '')]));
    if (!mentioned.size) return [];
    try { return (await this.skills(cwd, false)).filter(skill => skill.enabled !== false && mentioned.has(skill.name)).map(skill => ({ type: 'skill', name: skill.name, path: skill.path })); } catch { return []; }
  }
  async accountUsage(): Promise<AccountUsage> {
    if (this.accountCache && this.accountCache.expires > Date.now()) return this.accountCache.data;
    if (this.accountLoading) return this.accountLoading;
    this.accountLoading = (async () => {
      try {
        await this.start();
        const [limits, activity] = await Promise.allSettled([this.request('account/rateLimits/read', {}, 10000), this.request('account/usage/read', {}, 10000)]);
        const result = codexAccount(limits.status === 'fulfilled' ? limits.value : {}, activity.status === 'fulfilled' ? activity.value : undefined);
        if (result.status === 'unavailable') result.reason = '当前账号未提供 Codex 额度；请检查服务器登录状态或账号登录方式';
        return result;
      } catch { return unavailableUsage('codex', '暂未取得 Codex 额度，请检查服务器账号登录状态'); }
    })();
    try { const data = await this.accountLoading; this.accountCache = { data, expires: Date.now() + 60000 }; return data; } finally { this.accountLoading = undefined; }
  }
  async send(id: string, content: string, options: Record<string, unknown> = {}, attachments: ResolvedAttachment[] = []) {
    const session = this.sessions.get(id); if (!session) throw new HttpError(404, '会话不存在');
    if (session.processing) throw new HttpError(409, '当前会话仍在运行');
    if (/^\/compact\b/.test(content)) {
      if (!/^\/compact\s*$/.test(content)) throw new HttpError(400, 'Codex 的 /compact 不支持附加说明');
      if (!session.threadId) throw new HttpError(400, '还没有对话内容，无需压缩');
    }
    const model = typeof options.model === 'string' ? options.model : undefined, effort = typeof options.effort === 'string' ? options.effort : undefined;
    const selected = validateModel(await this.models(), model, effort);
    if (session.processing) throw new HttpError(409, '当前会话仍在运行');
    if (attachments.some(nativeImage) && selected?.images === false) throw new HttpError(400, '所选模型不支持图片输入');
    if (attachments.some(item => nativeImage(item) && item.size > 20 * 1024 * 1024)) throw new HttpError(413, '模型图片输入最大为 20MB');
    session.processing = true; this.persist();
    this.emit(session, { kind: 'text', role: 'user', content, attachments: attachments.map(({ name, size, mimeType }) => ({ name, size, mime: mimeType })) });
    try {
      await this.start();
      // 免审批：acceptEdits 保留工作区沙箱但不再询问；bypassPermissions 取消沙箱（与 CloudCLI 的映射一致）。
      const mode = options.permissionMode === 'bypassPermissions' || options.permissionMode === 'acceptEdits' ? options.permissionMode : 'default';
      const approvalPolicy = mode === 'default' ? 'on-request' : 'never', sandbox = mode === 'bypassPermissions' ? 'danger-full-access' : 'workspace-write';
      const config = { cwd: session.cwd, approvalPolicy, sandbox, ...(typeof options.model === 'string' ? { model: options.model } : {}) };
      if (!session.threadId) {
        const result = await this.request<{ thread: { id: string } }>('thread/start', config);
        session.threadId = result.thread.id; this.loaded.add(session.threadId); this.persist();
      } else if (!this.loaded.has(session.threadId)) {
        await this.request('thread/resume', { threadId: session.threadId, excludeTurns: true, ...config }); this.loaded.add(session.threadId);
      }
      // /compact 走 App Server 的原生压缩接口；它同样会发出 turn/started 与 turn/completed。
      if (/^\/compact\s*$/.test(content)) { await this.request('thread/compact/start', { threadId: session.threadId }); this.watchCompact(session); return; }
      const result = await this.request<{ turn: { id: string } }>('turn/start', { threadId: session.threadId, input: [{ type: 'text', text: withFileReferences(content, attachments) }, ...await this.skillInputs(session.cwd, content), ...attachments.filter(nativeImage).map(item => ({ type: 'localImage', path: item.path }))], model: model ?? null, effort: effort ?? null, approvalPolicy, sandboxPolicy: { type: sandbox === 'danger-full-access' ? 'dangerFullAccess' : 'workspaceWrite' } });
      session.turnId = result.turn.id; this.persist();
    } catch(e) { if (session.processing) this.finish(session, false, String(e)); }
  }
  /** 压缩没有 turn/started 就不会有 turn/completed；30 秒内没动静则收尾，避免会话一直显示运行中。 */
  private watchCompact(session: Session) {
    setTimeout(() => { if (session.processing && !session.turnId) this.finish(session, false, 'Codex 没有响应压缩请求'); }, 30000).unref();
  }
  async abort(id: string) {
    const s = this.sessions.get(id);
    if (s?.processing && s.threadId && s.turnId) await this.request('turn/interrupt', { threadId: s.threadId, turnId: s.turnId });
  }
  approve(requestId: string, allow: boolean, answers?: Record<string, { answers: string[] }>, remember = false) {
    const approval = this.approvals.get(requestId); if (!approval) return false;
    if (approval.questions && allow && !answers) throw new HttpError(400, '请填写问题后提交');
    this.write({ id: approval.rpcId, result: approval.questions ? { answers: allow ? answers : {} } : { decision: allow ? remember ? 'acceptForSession' : 'accept' : 'decline' } });
    this.approvals.delete(requestId); const session = this.sessions.get(approval.sessionId)!;
    this.emit(session, { kind: 'permission_resolved', requestId }); return true;
  }
  receive(input: unknown) {
    const decoded = rpcSchema.safeParse(input); if (!decoded.success) return;
    const frame = decoded.data;
    if (frame.id !== undefined && !frame.method) {
      const pending = this.pending.get(Number(frame.id)); if (!pending) return;
      this.pending.delete(Number(frame.id)); clearTimeout(pending.timer);
      if (frame.error) pending.reject(new Error(frame.error.message)); else pending.resolve(frame.result); return;
    }
    if (frame.method === 'account/rateLimits/updated') { this.accountCache = undefined; return; }
    const p = frame.params ?? {}, threadId = String(p.threadId ?? record(p.thread).id ?? '');
    const session = [...this.sessions.values()].find(s => s.threadId === threadId);
    if (frame.id !== undefined && frame.method) {
      if (session && frame.method === 'item/tool/requestUserInput') {
        const requestId = `codex:${crypto.randomUUID()}`;
        const event = this.emit(session, { kind: 'permission_request', requestId, toolName: '回答问题', interaction: 'questions', input: p });
        this.approvals.set(requestId, { rpcId: frame.id, sessionId: session.id, event, questions: true });
      } else if (session && ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(frame.method)) {
        const requestId = `codex:${crypto.randomUUID()}`;
        const item = session.events.findLast(event => event.kind === 'tool_use' && event.toolId === p.itemId);
        const event = this.emit(session, { kind: 'permission_request', requestId, toolName: frame.method.includes('commandExecution') ? '执行命令' : '修改文件', input: { ...record(item?.toolInput), ...p } });
        this.approvals.set(requestId, { rpcId: frame.id, sessionId: session.id, event });
      } else {
        // Never silently approve unsupported requests or user-input forms.
        this.write({ id: frame.id, error: { code: -32601, message: '该交互类型尚未支持，请在终端继续此会话。' } });
        if (session) this.emit(session, { kind: 'error', content: `需要终端处理的交互：${frame.method}` });
      } return;
    }
    if (!session) return;
    const item = record(p.item);
    switch (frame.method) {
      case 'thread/tokenUsage/updated': this.emit(session, { kind: 'token_usage', tokenUsage: p.tokenUsage, turnId: p.turnId }); break;
      case 'turn/started': session.turnId = String(record(p.turn).id); this.emit(session, { kind: 'status', content: 'Codex 正在工作' }); break;
      case 'item/agentMessage/delta': this.emit(session, { kind: 'stream_delta', content: String(p.delta ?? ''), itemId: p.itemId }); break;
      case 'item/reasoning/summaryTextDelta':
      case 'item/reasoning/textDelta':
        this.emit(session, { kind: 'thinking', content: String(p.delta ?? ''), itemId: p.itemId, channel: frame.method.includes('summary') ? 'summary' : 'reasoning', partIndex: p.summaryIndex ?? p.contentIndex ?? 0, mode: 'delta' }); break;
      case 'item/reasoning/summaryPartAdded': break;
      case 'item/commandExecution/outputDelta': this.emit(session, { kind: 'tool_result', toolId: String(p.itemId), content: String(p.delta ?? '') }); break;
      case 'item/started':
        if (!['agentMessage', 'userMessage', 'reasoning'].includes(String(item.type))) this.emit(session, { kind: 'tool_use', toolName: String(item.type), toolId: String(item.id), toolInput: item });
        break;
      case 'item/completed':
        if (item.type === 'agentMessage') this.emit(session, { kind: 'text', role: 'assistant', content: String(item.text ?? ''), itemId: item.id });
        else if (item.type === 'reasoning') {
          for (const [channel, parts] of [['summary', item.summary], ['reasoning', item.content]] as const) {
            if (Array.isArray(parts) && parts.some(part => typeof part === 'string' && part.length)) this.emit(session, { kind: 'thinking', itemId: item.id, channel, mode: 'snapshot', content: parts.filter((part): part is string => typeof part === 'string').join('\n\n') });
          }
        }
        else if (!['userMessage', 'reasoning'].includes(String(item.type))) this.emit(session, { kind: 'tool_result', toolId: String(item.id), toolResult: item });
        break;
      case 'turn/completed': this.finish(session, record(p.turn).status === 'completed', record(p.turn).error ? JSON.stringify(record(p.turn).error) : undefined); break;
      case 'error': this.emit(session, { kind: 'error', content: String(record(p.error).message ?? 'Codex 运行出错') }); break;
      case 'serverRequest/resolved': {
        const requestId = [...this.approvals].find(([, approval]) => approval.rpcId === p.requestId)?.[0]; if (requestId) { this.approvals.delete(requestId); this.emit(session, { kind: 'permission_resolved', requestId }); } break;
      }
      default:
        if (!frame.method?.startsWith('codex/event/')) this.emit(session, { kind: 'status', content: frame.method, details: p });
    }
  }
  close() { this.child?.kill('SIGTERM'); }
}
