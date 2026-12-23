import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from './files.ts';
import type { AgentConfigs } from './agent-config.ts';
import type { ProviderEndpoint, ProviderForm, ProviderView, ProviderTestResult } from '../shared/providers.ts';
import { providerFormSchema, type ProviderAgent } from '../shared/providers.ts';
import { parse } from 'smol-toml';

type Stored = ProviderForm & { id: string; apiKey: string };
type Store = { active: string | null; items: Stored[] };
type All = Record<ProviderAgent, Store>;
// 这几项由供应商切换接管；settings.json 里 env 的其它条目原样保留。
export const managedEnv = ['ANTHROPIC_BASE_URL', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_API_KEY', 'ANTHROPIC_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'CLAUDE_CODE_MAX_CONTEXT_TOKENS'];

/** "data.0.balance" / "data[0].balance" 形式的路径取值 */
export function pick(value: unknown, route: string): unknown {
  let current = value;
  for (const part of route.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (current && typeof current === 'object') current = (current as Record<string, unknown>)[part]; else return undefined;
  }
  return current;
}
export function fill(text: string, values: Record<string, string>) { return text.replace(/\{(key|base|model)\}/g, (_all, name: string) => values[name] ?? ''); }
const trimBase = (url: string) => url.replace(/\/+$/, '');
function modelRows(payload: unknown, endpoint?: ProviderEndpoint): unknown[] {
  const rows = endpoint?.extract ? pick(payload, endpoint.extract) : Array.isArray(payload) ? payload : pick(payload, 'data') ?? pick(payload, 'models');
  return Array.isArray(rows) ? rows : [];
}
export function modelIds(payload: unknown, endpoint?: ProviderEndpoint): string[] {
  const rows = modelRows(payload, endpoint), field = endpoint?.field || 'id';
  return [...new Set(rows.map(row => typeof row === 'string' ? row : pick(row, field) ?? pick(row, 'name')).filter((id): id is string => typeof id === 'string' && !!id))];
}
// 各家 /models 对窗口大小的叫法不同；读不到就留空，由用户填写。
const windowFields = ['context_length', 'context_window', 'max_input_tokens', 'max_model_len', 'max_context_length', 'context_size', 'inputTokenLimit', 'top_provider.context_length', 'limit.context', 'limits.max_context_window_tokens', 'model_info.max_input_tokens'];
export function modelWindows(payload: unknown, endpoint?: ProviderEndpoint): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of modelRows(payload, endpoint)) {
    const id = typeof row === 'string' ? undefined : pick(row, endpoint?.field || 'id') ?? pick(row, 'name'); if (typeof id !== 'string' || !id) continue;
    const size = windowFields.map(field => Number(pick(row, field))).find(value => Number.isInteger(value) && value >= 1000 && value <= 100_000_000);
    if (size) out[id] = size;
  }
  return out;
}
export function view(item: Stored, active: boolean): ProviderView {
  const { apiKey, ...rest } = item;
  return { ...rest, windows: rest.windows ?? {}, active, hasKey: !!apiKey, keyHint: apiKey ? '••••' + apiKey.slice(-4) : '' };
}


// Codex 的 config.toml 只改受管的两段（顶部 model_provider/model，末尾 [model_providers.relquay]），其余内容和注释原样保留。
const topBegin = '# relquay:begin', topEnd = '# relquay:end', tableBegin = '# relquay:table:begin', tableEnd = '# relquay:table:end', off = '# relquay-off: ';
const block = (text: string, begin: string, end: string, lead = '') => text.replace(new RegExp(`${lead}${begin}[\\s\\S]*?${end}\\n?`, 'g'), '');
export function codexConfig(text: string, item?: Stored, discard = false) {
  const window = item?.windows?.[item.mainModel], managed = window ? /^(model_provider|model|model_context_window)\s*=/ : /^(model_provider|model)\s*=/;
  let out = block(block(text, topBegin, topEnd), tableBegin, tableEnd, '\\n?');
  const lines = out.split('\n'); let inTop = true;
  out = lines.map(line => {
    if (/^\s*\[/.test(line)) inTop = false;
    if (inTop && line.startsWith(off)) return discard ? undefined : line.slice(off.length);
    return line;
  }).filter(line => line !== undefined).join('\n');
  if (item) { const top = out.split('\n'); inTop = true;
  out = top.map(line => {
    if (/^\s*\[/.test(line)) inTop = false;
    return inTop && managed.test(line) ? (discard ? undefined : off + line) : line;
  }).filter(line => line !== undefined).join('\n'); }
  if (!item) { parse(out); return out; }
  const q = (value: string) => JSON.stringify(value);
  const head = [topBegin, `model_provider = ${q('relquay')}`, ...(item.mainModel ? [`model = ${q(item.mainModel)}`] : []), ...(window ? [`model_context_window = ${window}`] : []), topEnd, ''].join('\n');
  const table = [tableBegin, '[model_providers.relquay]', `name = ${q(item.name)}`, `base_url = ${q(trimBase(item.baseUrl))}`, 'wire_api = "responses"', 'requires_openai_auth = false', ...(item.apiKey ? [`experimental_bearer_token = ${q(item.apiKey)}`] : []), tableEnd, ''].join('\n');
  const result = head + out + (out.endsWith('\n') || !out ? '' : '\n') + (out ? '\n' : '') + table;
  parse(result); return result;
}

export class Providers {
  private file: string;
  private locked = Promise.resolve();
  constructor(state: string, private configs: AgentConfigs, private fetcher: typeof fetch = fetch) { this.file = path.join(state, 'providers.json'); }
  private async loadAll(): Promise<All> {
    const empty = (): Store => ({ active: null, items: [] });
    try {
      const raw = JSON.parse(await fs.readFile(this.file, 'utf8')) as Partial<All> & Partial<Store>;
      // 旧版只有 Claude Code 一份，升级后归入 claude。
      if (!raw.claude && !raw.codex) return { claude: { active: raw.active ?? null, items: Array.isArray(raw.items) ? raw.items : [] }, codex: empty() };
      const fix = (store?: Store): Store => ({ active: store?.active ?? null, items: Array.isArray(store?.items) ? store.items : [] });
      return { claude: fix(raw.claude), codex: fix(raw.codex) };
    } catch { return { claude: empty(), codex: empty() }; }
  }
  private async load(agent: ProviderAgent): Promise<Store> { return (await this.loadAll())[agent]; }
  private async save(agent: ProviderAgent, store: Store) {
    const all = await this.loadAll(); all[agent] = store;
    const temp = this.file + '.' + randomUUID() + '.tmp';
    await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
    await fs.writeFile(temp, JSON.stringify(all), { mode: 0o600 });
    await fs.rename(temp, this.file);
  }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.locked.then(work, work); this.locked = run.then(() => undefined, () => undefined); return run;
  }
  private async settings() {
    const doc = await this.configs.read('claude');
    let value: Record<string, unknown> = {};
    if (doc.content.trim()) { try { value = JSON.parse(doc.content); } catch { throw new HttpError(400, 'Claude Code 的 settings.json 不是合法 JSON，请先在“配置”里修正'); } }
    return { doc, value };
  }
  /** 第一次使用时，把配置文件里已有的自定义接口收进来，避免切换后丢失。 */
  private async adopt(agent: ProviderAgent, store: Store) {
    if (store.items.length) return store;
    let item: Stored | undefined;
    if (agent === 'claude') {
      const { value } = await this.settings(), env = (value.env ?? {}) as Record<string, unknown>, base = env.ANTHROPIC_BASE_URL;
      if (typeof base !== 'string' || !base) return store;
      const token = typeof env.ANTHROPIC_AUTH_TOKEN === 'string' ? env.ANTHROPIC_AUTH_TOKEN : typeof env.ANTHROPIC_API_KEY === 'string' ? env.ANTHROPIC_API_KEY : '';
      const text = (name: string) => typeof env[name] === 'string' ? env[name] as string : '', main = text('ANTHROPIC_MODEL'), size = Number(env.CLAUDE_CODE_MAX_CONTEXT_TOKENS);
      item = { id: randomUUID(), name: '当前配置', baseUrl: base, apiKey: token, authHeader: typeof env.ANTHROPIC_API_KEY === 'string' && !env.ANTHROPIC_AUTH_TOKEN ? 'x-api-key' : 'bearer', models: [], windows: main && Number.isInteger(size) && size >= 1000 ? { [main]: size } : {}, mainModel: main, opusModel: text('ANTHROPIC_DEFAULT_OPUS_MODEL'), sonnetModel: text('ANTHROPIC_DEFAULT_SONNET_MODEL'), haikuModel: text('ANTHROPIC_DEFAULT_HAIKU_MODEL') };
    } else {
      let config: Record<string, unknown>;
      try { config = parse((await this.configs.read('codex')).content); } catch { return store; }
      const key = config.model_provider, table = typeof key === 'string' ? (config.model_providers as Record<string, Record<string, unknown>> | undefined)?.[key] : undefined;
      if (!table || typeof table.base_url !== 'string') return store;
      item = { id: randomUUID(), name: typeof table.name === 'string' && table.name ? table.name : String(key), baseUrl: table.base_url, apiKey: typeof table.experimental_bearer_token === 'string' ? table.experimental_bearer_token : '', authHeader: 'bearer', models: [], windows: typeof config.model === 'string' && typeof config.model_context_window === 'number' ? { [config.model]: config.model_context_window } : {}, mainModel: typeof config.model === 'string' ? config.model : '', opusModel: '', sonnetModel: '', haikuModel: '' };
    }
    const next = { active: item.id, items: [item] };
    // Codex 的原有 provider 行改写成受管形式（内容相同），之后切回官方登录才不会又被原行带回去。
    if (agent === 'codex') await this.apply(agent, item, true);
    await this.save(agent, next); return next;
  }
  async list(agent: ProviderAgent) {
    return this.exclusive(async () => { const store = await this.adopt(agent, await this.load(agent)); return { active: store.active, items: store.items.map(item => view(item, item.id === store.active)) }; });
  }
  /** 当前启用的供应商（官方登录时为空）。 */
  async current(agent: ProviderAgent): Promise<ProviderView | undefined> {
    const store = await this.load(agent), item = store.items.find(entry => entry.id === store.active);
    return item ? view(item, true) : undefined;
  }
  async upsert(agent: ProviderAgent, id: string | undefined, input: unknown) {
    const form = providerFormSchema.parse(input), key = z.object({ apiKey: z.string().max(4000).optional() }).parse(input).apiKey;
    return this.exclusive(async () => {
      const store = await this.load(agent), found = id ? store.items.find(item => item.id === id) : undefined;
      if (id && !found) throw new HttpError(404, '供应商不存在');
      const next: Stored = { ...form, authHeader: agent === 'codex' ? 'bearer' : form.authHeader, models: [...new Set(form.models)], windows: Object.fromEntries(Object.entries(form.windows).filter(([name]) => [...form.models, form.mainModel, form.opusModel, form.sonnetModel, form.haikuModel].includes(name))), id: found?.id ?? randomUUID(), apiKey: key === undefined || key === '' ? found?.apiKey ?? '' : key.trim() };
      store.items = found ? store.items.map(item => item === found ? next : item) : [...store.items, next];
      await this.save(agent, store);
      if (store.active === next.id) await this.apply(agent, next);
      return view(next, store.active === next.id);
    });
  }
  async remove(agent: ProviderAgent, id: string) {
    return this.exclusive(async () => {
      const store = await this.load(agent);
      if (!store.items.some(item => item.id === id)) throw new HttpError(404, '供应商不存在');
      if (store.active === id) { await this.apply(agent, undefined); store.active = null; }
      store.items = store.items.filter(item => item.id !== id); await this.save(agent, store);
    });
  }
  /** id 为空表示切回官方登录。Claude Code 写 settings.json 的 env，Codex 写 config.toml；下一轮对话起生效。 */
  async activate(agent: ProviderAgent, id: string | null) {
    return this.exclusive(async () => {
      const store = await this.load(agent), item = id ? store.items.find(entry => entry.id === id) : undefined;
      if (id && !item) throw new HttpError(404, '供应商不存在');
      await this.apply(agent, item); store.active = item?.id ?? null; await this.save(agent, store);
    });
  }
  private async apply(agent: ProviderAgent, item?: Stored, discard = false) {
    if (agent === 'codex') {
      const doc = await this.configs.read('codex');
      try { await this.configs.write('codex', codexConfig(doc.content, item, discard), doc.revision); } catch(e) { if (e instanceof HttpError) throw e; throw new HttpError(400, 'Codex 的 config.toml 格式有误，请先在“配置”里修正'); }
      return;
    }
    const { doc, value } = await this.settings(), env = { ...(value.env && typeof value.env === 'object' && !Array.isArray(value.env) ? value.env as Record<string, unknown> : {}) };
    for (const name of managedEnv) delete env[name];
    if (item) {
      env.ANTHROPIC_BASE_URL = trimBase(item.baseUrl);
      if (item.apiKey) env[item.authHeader === 'x-api-key' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN'] = item.apiKey;
      for (const [name, model] of [['ANTHROPIC_MODEL', item.mainModel], ['ANTHROPIC_DEFAULT_OPUS_MODEL', item.opusModel], ['ANTHROPIC_DEFAULT_SONNET_MODEL', item.sonnetModel], ['ANTHROPIC_DEFAULT_HAIKU_MODEL', item.haikuModel]] as const) if (model) env[name] = model;
      // 不告诉 Claude Code 的话，它会把不认识的模型当成 1M 窗口，快满时也不会自动压缩。
      const window = item.windows?.[item.mainModel]; if (window) env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(window);
    }
    const next = { ...value, env }; if (!Object.keys(env).length) delete (next as Record<string, unknown>).env;
    await this.configs.write('claude', JSON.stringify(next, null, 2) + '\n', doc.revision);
  }
  private async find(agent: ProviderAgent, id: string) {
    const item = (await this.load(agent)).items.find(entry => entry.id === id);
    if (!item) throw new HttpError(404, '供应商不存在');
    return item;
  }
  /** 表单里尚未保存的内容也能直接测试：用表单值覆盖已保存的，密钥留空则沿用已保存的。 */
  private async resolve(agent: ProviderAgent, id: string | undefined, input: unknown) {
    const form = providerFormSchema.parse(input), key = z.object({ apiKey: z.string().max(4000).optional() }).parse(input).apiKey;
    const saved = id ? await this.find(agent, id) : undefined;
    return { ...form, authHeader: agent === 'codex' ? 'bearer' : form.authHeader, apiKey: key ? key.trim() : saved?.apiKey ?? '' } as Stored;
  }
  private async request(item: Stored, endpoint: { url: string; method?: string; body?: string; headers?: Record<string, string> }, model = '') {
    const values = { key: item.apiKey, base: trimBase(item.baseUrl), model }, url = fill(endpoint.url, values);
    const target = /^https?:\/\//i.test(url) ? url : values.base + (url.startsWith('/') ? '' : '/') + url;
    if (!/^https?:\/\//i.test(target)) throw new HttpError(400, '接口地址必须以 http:// 或 https:// 开头');
    const headers: Record<string, string> = { Accept: 'application/json', 'anthropic-version': '2023-06-01' };
    if (item.apiKey) { if (item.authHeader === 'x-api-key') headers['x-api-key'] = item.apiKey; else headers.Authorization = 'Bearer ' + item.apiKey; }
    for (const [name, text] of Object.entries(endpoint.headers ?? {})) headers[name] = fill(text, values);
    const method = (endpoint.method ?? 'GET').toUpperCase(), body = method === 'GET' ? undefined : fill(endpoint.body ?? '', values);
    if (body) headers['Content-Type'] ??= 'application/json';
    const started = Date.now();
    try {
      const response = await this.fetcher(target, { method, headers, body, signal: AbortSignal.timeout(20000), redirect: 'manual' });
      const text = (await response.text()).slice(0, 2_000_000); let json: unknown; try { json = JSON.parse(text); } catch { /* 非 JSON 响应 */ }
      return { status: response.status, ok: response.ok, ms: Date.now() - started, text, json };
    } catch(e) {
      const name = (e as Error).name, cause = (e as { cause?: { code?: string } }).cause?.code;
      throw new HttpError(502, name === 'TimeoutError' ? '连接超时（20 秒）' : '无法连接：' + (cause ?? (e as Error).message));
    }
  }
  private static failure(result: { status: number; text: string; json: unknown }) {
    const message = pick(result.json, 'error.message') ?? pick(result.json, 'message') ?? pick(result.json, 'error');
    return `HTTP ${result.status}` + (typeof message === 'string' && message ? '：' + message.slice(0, 200) : result.text && !result.json ? '：' + result.text.slice(0, 120).replace(/\s+/g, ' ') : '');
  }
  async fetchModels(agent: ProviderAgent, id: string | undefined, input: unknown) {
    const item = await this.resolve(agent, id, input), endpoint = item.modelsApi, result = await this.request(item, { url: endpoint?.url || '/v1/models', method: endpoint?.method, body: endpoint?.body, headers: endpoint?.headers });
    if (!result.ok) throw new HttpError(502, Providers.failure(result));
    const models = modelIds(result.json, endpoint);
    if (!models.length) throw new HttpError(502, '接口可以访问，但没有读到模型列表；可在“自定义接口”里指定列表路径');
    return { models, windows: modelWindows(result.json, endpoint) };
  }
  async test(agent: ProviderAgent, id: string | undefined, input: unknown): Promise<ProviderTestResult> {
    const item = await this.resolve(agent, id, input), endpoint = item.testApi;
    const model = item.mainModel || item.sonnetModel || item.models[0] || '';
    try {
      const result = endpoint?.url
        ? await this.request(item, { url: endpoint.url, method: endpoint.method, body: endpoint.body, headers: endpoint.headers }, model)
        : model
          ? await this.request(item, agent === 'codex' ? { url: '/v1/responses', method: 'POST', body: JSON.stringify({ model, input: 'hi', max_output_tokens: 16 }) } : { url: '/v1/messages', method: 'POST', body: JSON.stringify({ model, max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }) }, model)
          : await this.request(item, { url: item.modelsApi?.url || '/v1/models', method: item.modelsApi?.method, body: item.modelsApi?.body, headers: item.modelsApi?.headers });
      return result.ok ? { ok: true, ms: result.ms, message: '连接正常' + (endpoint?.url || !model ? '' : ' · ' + model) } : { ok: false, ms: result.ms, message: Providers.failure(result) };
    } catch(e) { return { ok: false, ms: 0, message: e instanceof Error ? e.message : String(e) }; }
  }
  async balance(agent: ProviderAgent, id: string | undefined, input: unknown) {
    const item = await this.resolve(agent, id, input), endpoint = item.balanceApi;
    if (!endpoint?.url) throw new HttpError(400, '请先在“自定义接口”里填写余额接口');
    const result = await this.request(item, endpoint);
    if (!result.ok) throw new HttpError(502, Providers.failure(result));
    const found = endpoint.extract ? pick(result.json, endpoint.extract) : result.json;
    if (found === undefined || found === null || typeof found === 'object') throw new HttpError(502, '接口返回了数据，但没有按路径找到余额；请检查“余额路径”');
    const raw = String(found), number = Number(raw), shown = Number.isFinite(number) ? String(Math.round(number * 10000) / 10000) : raw;
    return { balance: (endpoint.unit ?? '') + shown + (endpoint.suffix ?? ''), raw };
  }
}
