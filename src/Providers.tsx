import { useCallback, useEffect, useState } from 'react';
import { Check, ChevronRight, CloudDownload, LoaderCircle, Pencil, Plus, ShieldCheck, Trash2, Wallet, Zap } from 'lucide-react';
import { api, post } from './api';
import { Sheet } from './Files';
import { parseWindow, windowText } from '../shared/context';
import type { ProviderAgent, ProviderEndpoint, ProviderForm, ProviderTestResult, ProviderView } from '../shared/providers';

type List = { active: string | null; items: ProviderView[] };
type Draft = ProviderForm & { id?: string; apiKey: string; keyHint: string };
const blank: Draft = { name: '', baseUrl: '', authHeader: 'bearer', models: [], windows: {}, mainModel: '', opusModel: '', sonnetModel: '', haikuModel: '', apiKey: '', keyHint: '' };
const host = (url: string) => { try { return new URL(url).host; } catch { return url; } };
const agentName: Record<ProviderAgent, string> = { claude: 'Claude Code', codex: 'Codex' };
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function ProvidersPanel({ agent, toast }: { agent: ProviderAgent; toast: (text: string) => void }) {
  const base = `/api/agents/${agent}/providers`, actions = `/api/agents/${agent}/provider-actions`;
  const [list, setList] = useState<List>(), [error, setError] = useState(''), [draft, setDraft] = useState<Draft>(), [busy, setBusy] = useState(''), [balances, setBalances] = useState<Record<string, string>>({});
  const load = useCallback(() => api<List>(base).then(setList).catch(e => setError(message(e))), [base]);
  useEffect(() => { void load(); }, [load]);
  async function activate(id: string | null) {
    if ((list?.active ?? null) === id) return;
    setBusy(id ?? 'official'); setError('');
    try { setList(await post<List>(actions + '/activate', { id })); toast('已切换，下一轮对话起生效'); } catch(e) { setError(message(e)); } finally { setBusy(''); }
  }
  async function balance(item: ProviderView) {
    setBusy('bal' + item.id);
    try { const value = await post<{ balance: string }>(actions + '/balance', { id: item.id, form: item }); setBalances(old => ({ ...old, [item.id]: value.balance })); } catch(e) { toast(message(e)); } finally { setBusy(''); }
  }
  return <>
    {draft && <ProviderForm agent={agent} draft={draft} close={() => setDraft(undefined)} saved={() => { setDraft(undefined); void load(); }} toast={toast}/>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    <div className="group provider-list">
      <button className={'row' + (!list?.active ? ' selected' : '')} aria-pressed={!list?.active} disabled={!list} onClick={() => void activate(null)}><ShieldCheck size={20}/><span><strong>官方登录</strong></span>{busy === 'official' ? <LoaderCircle size={18} className="spin"/> : !list?.active && list && <Check size={18}/>}</button>
      {list?.items.map(item => <div className="provider-row" key={item.id}>
        <button className={'row' + (item.active ? ' selected' : '')} aria-pressed={item.active} onClick={() => void activate(item.id)}><Zap size={20}/><span><strong>{item.name}</strong><small>{host(item.baseUrl)}{balances[item.id] ? ' · ' + balances[item.id] : ''}</small></span>{busy === item.id ? <LoaderCircle size={18} className="spin"/> : item.active && <Check size={18}/>}</button>
        {item.balanceApi?.url && <button className="icon-button" aria-label={item.name + ' 查询余额'} onClick={() => void balance(item)}>{busy === 'bal' + item.id ? <LoaderCircle size={17} className="spin"/> : <Wallet size={17}/>}</button>}
        <button className="icon-button" aria-label={'编辑 ' + item.name} onClick={() => setDraft({ ...item, apiKey: '' })}><Pencil size={17}/></button>
      </div>)}
    </div>
    <button className="primary full" onClick={() => setDraft({ ...blank })}><Plus size={17}/>添加供应商</button>
  </>;
}

function EndpointFields({ label, value, onChange, kind }: { label: string; value?: ProviderEndpoint; onChange: (value?: ProviderEndpoint) => void; kind: 'models' | 'test' | 'balance' }) {
  const current: ProviderEndpoint = value ?? { url: '' }, set = (patch: Partial<ProviderEndpoint>) => onChange({ ...current, ...patch });
  const [headers, setHeaders] = useState(() => current.headers ? JSON.stringify(current.headers) : '');
  return <details className="endpoint" open={!!value?.url}><summary>{label}<ChevronRight size={15}/></summary>
    <label className="field">地址<input aria-label={label + '地址'} value={current.url} placeholder={kind === 'models' ? '默认 /v1/models' : kind === 'test' ? '默认发一条极短消息' : 'https://…/balance 或 /路径'} onChange={e => set({ url: e.target.value })} autoCapitalize="off" spellCheck={false}/></label>
    <div className="segmented" role="group" aria-label={label + '方法'}>{(['GET', 'POST'] as const).map(m => <button type="button" key={m} aria-pressed={(current.method ?? 'GET') === m} onClick={() => set({ method: m })}>{m}</button>)}</div>
    {kind !== 'test' && <label className="field">{kind === 'models' ? '列表路径（如 data）' : '余额路径（如 data.balance）'}<input value={current.extract ?? ''} onChange={e => set({ extract: e.target.value })} autoCapitalize="off" spellCheck={false}/></label>}
    {kind === 'models' && <label className="field">模型 ID 字段<input value={current.field ?? ''} placeholder="id" onChange={e => set({ field: e.target.value })} autoCapitalize="off" spellCheck={false}/></label>}
    {kind === 'balance' && <div className="field-pair"><label className="field">前缀<input value={current.unit ?? ''} placeholder="¥" onChange={e => set({ unit: e.target.value })}/></label><label className="field">后缀<input value={current.suffix ?? ''} placeholder="USD" onChange={e => set({ suffix: e.target.value })}/></label></div>}
    <label className="field">请求头（JSON，可用 {'{key}'}）<input value={headers} placeholder='{"X-Token":"{key}"}' onChange={e => { setHeaders(e.target.value); try { const parsed = e.target.value.trim() ? JSON.parse(e.target.value) : undefined; set({ headers: parsed }); } catch { /* 输入未完成 */ } }} autoCapitalize="off" spellCheck={false}/></label>
    {(current.method ?? 'GET') === 'POST' && <label className="field">请求体<textarea rows={3} value={current.body ?? ''} onChange={e => set({ body: e.target.value })} autoCapitalize="off" spellCheck={false}/></label>}
  </details>;
}

function ProviderForm({ agent, draft: initial, close, saved, toast }: { agent: ProviderAgent; draft: Draft; close: () => void; saved: () => void; toast: (text: string) => void }) {
  const base = `/api/agents/${agent}/providers`, actions = `/api/agents/${agent}/provider-actions`;
  const [draft, setDraft] = useState(initial), [busy, setBusy] = useState(''), [error, setError] = useState(''), [result, setResult] = useState<{ ok: boolean; text: string }>(), [confirmDelete, setConfirmDelete] = useState(false);
  const update = (patch: Partial<Draft>) => { setDraft(old => ({ ...old, ...patch })); setResult(undefined); };
  const body = () => { const { id: _id, keyHint: _hint, ...form } = draft; return form; };
  const call = async (name: string, work: () => Promise<void>) => { setBusy(name); setError(''); try { await work(); } catch(e) { setError(message(e)); } finally { setBusy(''); } };
  const target = { id: draft.id, form: body() };
  const fetchModels = () => call('models', async () => { const value = await post<{ models: string[]; windows: Record<string, number> }>(actions + '/models', target), mainModel = draft.mainModel || value.models[0] || '', windows = { ...value.windows, ...draft.windows }; update({ models: value.models, windows, mainModel }); setSize(windowText(windows[mainModel])); setResult({ ok: true, text: `读取到 ${value.models.length} 个模型` }); });
  const test = () => call('test', async () => { const value = await post<ProviderTestResult>(actions + '/test', target); setResult({ ok: value.ok, text: value.message + (value.ms ? ` · ${value.ms} ms` : '') }); });
  const balance = () => call('balance', async () => { const value = await post<{ balance: string }>(actions + '/balance', target); setResult({ ok: true, text: '余额 ' + value.balance }); });
  const save = () => call('save', async () => { await api(draft.id ? base + '/' + draft.id : base, { method: draft.id ? 'PUT' : 'POST', body: JSON.stringify(body()) }); toast('已保存'); saved(); });
  const remove = () => call('delete', async () => { await api(base + '/' + draft.id, { method: 'DELETE' }); toast('已删除'); saved(); });
  // 窗口大小跟着主模型走：换主模型时显示那个模型已知的值。
  const [size, setSize] = useState(windowText(initial.windows[initial.mainModel])), badSize = !!size.trim() && !parseWindow(size);
  const chooseMain = (mainModel: string) => { update({ mainModel }); setSize(windowText(draft.windows[mainModel])); };
  const changeSize = (text: string) => { setSize(text); const { [draft.mainModel]: _old, ...windows } = draft.windows, value = parseWindow(text); update({ windows: value ? { ...windows, [draft.mainModel]: value } : windows }); };
  const ready = !!draft.name.trim() && !!draft.baseUrl.trim() && !badSize;
  const mapField = (label: string, field: 'opusModel' | 'sonnetModel' | 'haikuModel') => <label className="field">{label}<input value={draft[field]} list="provider-models" onChange={e => update({ [field]: e.target.value } as Partial<Draft>)} autoCapitalize="off" spellCheck={false}/></label>;
  return <Sheet title={(draft.id ? '编辑' : '添加') + agentName[agent] + ' 供应商'} close={close}>
    {error && <div className="error-banner" role="alert">{error}</div>}
    <label className="field">名称<input aria-label="名称" value={draft.name} onChange={e => update({ name: e.target.value })}/></label>
    <label className="field">接口地址<input aria-label="接口地址" value={draft.baseUrl} placeholder="https://api.example.com" onChange={e => update({ baseUrl: e.target.value })} autoCapitalize="off" spellCheck={false} inputMode="url"/></label>
    <label className="field">API Key<input aria-label="API Key" type="password" value={draft.apiKey} placeholder={draft.keyHint || ''} onChange={e => update({ apiKey: e.target.value })} autoComplete="off" autoCapitalize="off" spellCheck={false}/></label>
    {agent === 'claude' && <div className="segmented" role="group" aria-label="认证方式">{([['bearer', 'Bearer'], ['x-api-key', 'x-api-key']] as const).map(([id, label]) => <button type="button" key={id} aria-pressed={draft.authHeader === id} onClick={() => update({ authHeader: id })}>{label}</button>)}</div>}
    <datalist id="provider-models">{draft.models.map(id => <option key={id} value={id}/>)}</datalist>
    <div className="field-pair model-window"><label className="field">主模型<input value={draft.mainModel} list="provider-models" onChange={e => chooseMain(e.target.value)} autoCapitalize="off" spellCheck={false}/></label><label className="field">上下文窗口<input value={size} placeholder="如 128K" disabled={!draft.mainModel} aria-invalid={badSize} onChange={e => changeSize(e.target.value)} autoCapitalize="off" spellCheck={false}/></label></div>
    <div className="provider-tools"><button className="secondary" disabled={!!busy || !draft.baseUrl} onClick={() => void fetchModels()}>{busy === 'models' ? <LoaderCircle size={16} className="spin"/> : <CloudDownload size={16}/>}获取模型</button><button className="secondary" disabled={!!busy || !draft.baseUrl} onClick={() => void test()}>{busy === 'test' ? <LoaderCircle size={16} className="spin"/> : <Zap size={16}/>}测试连接</button>{draft.balanceApi?.url && <button className="secondary" disabled={!!busy} onClick={() => void balance()}>{busy === 'balance' ? <LoaderCircle size={16} className="spin"/> : <Wallet size={16}/>}余额</button>}</div>
    {result && <p className={'provider-result ' + (result.ok ? 'ok' : 'bad')} role="status">{result.text}</p>}
    {!!draft.models.length && <div className="model-chips" role="group" aria-label="可用模型">{draft.models.slice(0, 60).map(id => <button type="button" key={id} aria-pressed={draft.mainModel === id} onClick={() => chooseMain(id)}>{id}</button>)}</div>}
    {agent === 'claude' && <details className="endpoint"><summary>模型映射<ChevronRight size={15}/></summary>{mapField('Opus 对应', 'opusModel')}{mapField('Sonnet 对应', 'sonnetModel')}{mapField('Haiku 对应', 'haikuModel')}</details>}
    <EndpointFields label="自定义模型接口" kind="models" value={draft.modelsApi} onChange={value => update({ modelsApi: value })}/>
    <EndpointFields label="自定义测试接口" kind="test" value={draft.testApi} onChange={value => update({ testApi: value })}/>
    <EndpointFields label="自定义余额接口" kind="balance" value={draft.balanceApi} onChange={value => update({ balanceApi: value })}/>
    <div className="sheet-footer"><button className="primary full" disabled={!ready || !!busy} onClick={() => void save()}>{busy === 'save' ? <LoaderCircle size={17} className="spin"/> : <Check size={17}/>}保存</button></div>
    {draft.id && (confirmDelete ? <div className="interaction-actions"><button onClick={() => setConfirmDelete(false)}>取消</button><button className="primary danger" disabled={!!busy} onClick={() => void remove()}><Trash2 size={16}/>确认删除</button></div> : <button className="secondary full danger-text" onClick={() => setConfirmDelete(true)}><Trash2 size={16}/>删除供应商</button>)}
  </Sheet>;
}
