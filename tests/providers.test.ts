import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentConfigs } from '../server/agent-config.ts';
import { Providers, codexConfig, modelIds, modelWindows, pick } from '../server/providers.ts';

async function setup(responses: (url: string, init: RequestInit) => unknown = () => ({})) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'providers-')), claude = path.join(dir, 'claude'), state = path.join(dir, 'state');
  await fs.mkdir(claude); await fs.mkdir(state);
  await fs.writeFile(path.join(claude, 'settings.json'), JSON.stringify({ model: 'sonnet', env: { KEEP: '1' } }));
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => { calls.push({ url, init }); const out = responses(url, init) as { status?: number; body?: unknown }; return new Response(JSON.stringify(out.body ?? out), { status: out.status ?? 200 }); }) as unknown as typeof fetch;
  await fs.mkdir(path.join(dir, 'codex'));
  await fs.writeFile(path.join(dir, 'codex', 'config.toml'), '# 我的注释\nmodel = "gpt-5"\nmodel_reasoning_effort = "high"\n\n[tui]\nscreen = true\n');
  const providers = new Providers(state, new AgentConfigs({ claude, codex: path.join(dir, 'codex') }), fetcher);
  const settings = async () => JSON.parse(await fs.readFile(path.join(claude, 'settings.json'), 'utf8'));
  const codexText = () => fs.readFile(path.join(dir, 'codex', 'config.toml'), 'utf8');
  return { providers, calls, settings, state, codexText, dir };
}
const form = { name: '中转', baseUrl: 'https://api.example.com/', apiKey: 'sk-secret-1234', authHeader: 'bearer', models: [], mainModel: 'glm-4.6' };

test('json paths and model lists', () => {
  assert.equal(pick({ a: [{ b: 5 }] }, 'a[0].b'), 5);
  assert.deepEqual(modelIds({ data: [{ id: 'a' }, { id: 'b' }] }), ['a', 'b']);
  assert.deepEqual(modelIds({ result: { list: [{ model: 'x' }] } }, { url: '', extract: 'result.list', field: 'model' }), ['x']);
});

test('activating writes only the managed env keys and official login restores them', async () => {
  const { providers, settings } = await setup();
  const created = await providers.upsert('claude', undefined, form);
  assert.equal(created.hasKey, true); assert.ok(!('apiKey' in created)); assert.equal(created.keyHint, '••••1234');
  await providers.activate('claude', created.id);
  let value = await settings();
  assert.deepEqual(value.env, { KEEP: '1', ANTHROPIC_BASE_URL: 'https://api.example.com', ANTHROPIC_AUTH_TOKEN: 'sk-secret-1234', ANTHROPIC_MODEL: 'glm-4.6' });
  assert.equal(value.model, 'sonnet');
  await providers.activate('claude', null);
  value = await settings(); assert.deepEqual(value.env, { KEEP: '1' });
  assert.equal((await providers.list('claude')).active, null);
});

test('editing keeps the saved key when left blank and re-applies when active', async () => {
  const { providers, settings } = await setup();
  const created = await providers.upsert('claude', undefined, form); await providers.activate('claude', created.id);
  await providers.upsert('claude', created.id, { ...form, apiKey: '', mainModel: 'glm-5' });
  const value = await settings(); assert.equal(value.env.ANTHROPIC_AUTH_TOKEN, 'sk-secret-1234'); assert.equal(value.env.ANTHROPIC_MODEL, 'glm-5');
  assert.equal((await providers.current('claude'))?.mainModel, 'glm-5');
  await providers.remove('claude', created.id); assert.deepEqual((await settings()).env, { KEEP: '1' });
});

test('an existing custom endpoint in settings.json is adopted, not lost', async () => {
  const { providers, settings, state } = await setup();
  await fs.writeFile(path.join(path.dirname(state), 'claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://old.example', ANTHROPIC_AUTH_TOKEN: 'tok-9999' } }));
  const list = await providers.list('claude');
  assert.equal(list.items.length, 1); assert.equal(list.items[0].active, true); assert.equal(list.items[0].baseUrl, 'https://old.example');
  await providers.activate('claude', null); assert.equal((await settings()).env, undefined);
  await providers.activate('claude', list.items[0].id); assert.equal((await settings()).env.ANTHROPIC_AUTH_TOKEN, 'tok-9999');
});

test('fetching models, testing and balance, default and custom', async () => {
  const { providers, calls } = await setup((url, init) => {
    if (url.endsWith('/v1/models')) return { data: [{ id: 'm1' }, { id: 'm2' }] };
    if (url.endsWith('/v1/messages')) return { id: 'x' };
    if (url === 'https://api.example.com/custom/models') return { result: { list: ['c1'] } };
    if (url === 'https://billing.example/me') return { data: { balance: 12.34567 } };
    if (url.endsWith('/bad')) return { status: 401, body: { error: { message: 'invalid key' } } };
    throw new Error('unexpected ' + url + init.method);
  });
  assert.deepEqual(await providers.fetchModels('claude', undefined, form), { models: ['m1', 'm2'], windows: {} });
  assert.equal(calls[0].url, 'https://api.example.com/v1/models'); assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer sk-secret-1234');
  const tested = await providers.test('claude', undefined, form); assert.equal(tested.ok, true);
  const last = calls.at(-1)!; assert.equal(last.url, 'https://api.example.com/v1/messages'); assert.equal(JSON.parse(String(last.init.body)).model, 'glm-4.6');
  assert.deepEqual(await providers.fetchModels('claude', undefined, { ...form, modelsApi: { url: '/custom/models', extract: 'result.list' } }), { models: ['c1'], windows: {} });
  assert.equal((await providers.balance('claude', undefined, { ...form, balanceApi: { url: 'https://billing.example/me', extract: 'data.balance', unit: '¥' } })).balance, '¥12.3457');
  const bad = await providers.test('claude', undefined, { ...form, testApi: { url: '/bad' } }); assert.equal(bad.ok, false); assert.match(bad.message, /401.*invalid key/);
  await assert.rejects(providers.balance('claude', undefined, form), /余额接口/);
  const keyed = await providers.fetchModels('claude', undefined, { ...form, authHeader: 'x-api-key' }).then(() => calls.at(-1)!.init.headers as Record<string, string>);
  assert.equal(keyed['x-api-key'], 'sk-secret-1234'); assert.equal(keyed.Authorization, undefined);
});

import { fixture } from './helpers.ts';
test('per-conversation model and effort survive on the server and go away with the conversation', async t => {
  const f = await fixture(); t.after(f.close);
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(await (await f.call(`/api/conversations/${id}/prefs`)).json(), null);
  assert.equal((await f.call(`/api/conversations/${id}/prefs`, { method: 'PUT', body: JSON.stringify({ model: 'opus', effort: 'high' }) })).status, 200);
  assert.deepEqual(await (await f.call(`/api/conversations/${id}/prefs`)).json(), { model: 'opus', effort: 'high' });
  assert.equal((await f.call(`/api/conversations/${id}/prefs`, { method: 'PUT', body: JSON.stringify({ model: 1 }) })).status, 400);
});

import { parse } from 'smol-toml';
test('Codex and Claude Code providers are separate: each switch touches only its own config', async () => {
  const { providers, settings, codexText } = await setup();
  const before = await codexText();
  const claude = await providers.upsert('claude', undefined, form); await providers.activate('claude', claude.id);
  assert.equal(await codexText(), before, 'a Claude Code switch leaves Codex untouched');
  assert.deepEqual((await providers.list('codex')).items, []);
  const codex = await providers.upsert('codex', undefined, { ...form, name: 'Codex 中转', mainModel: 'step-5' });
  assert.equal((await settings()).env.ANTHROPIC_MODEL, 'glm-4.6', 'a Codex save leaves Claude Code untouched');
  await providers.activate('codex', codex.id);
  const active = parse(await codexText()) as Record<string, any>;
  assert.equal(active.model_provider, 'relquay'); assert.equal(active.model, 'step-5'); assert.equal(active.model_reasoning_effort, 'high');
  assert.equal(active.model_providers.relquay.base_url, 'https://api.example.com'); assert.equal(active.model_providers.relquay.experimental_bearer_token, 'sk-secret-1234'); assert.equal(active.tui.screen, true);
  assert.match(await codexText(), /# 我的注释/); assert.equal((await settings()).env.ANTHROPIC_MODEL, 'glm-4.6');
  await providers.activate('codex', null);
  assert.equal(await codexText(), before, 'official login restores the original file exactly');
  assert.equal((await settings()).env.ANTHROPIC_MODEL, 'glm-4.6');
});

test('an existing Codex custom provider is adopted and official login really turns it off', async () => {
  const { providers, dir, codexText } = await setup();
  await fs.writeFile(path.join(dir, 'codex', 'config.toml'), 'model = "step-5"\nmodel_provider = "jyxc"\n\n[model_providers.jyxc]\nname = "jyxc"\nbase_url = "https://co.example.com"\nwire_api = "responses"\nexperimental_bearer_token = "tok-abcd"\n');
  const list = await providers.list('codex');
  assert.equal(list.items.length, 1); assert.equal(list.items[0].name, 'jyxc'); assert.equal(list.items[0].mainModel, 'step-5'); assert.equal(list.items[0].active, true);
  assert.equal((parse(await codexText()) as Record<string, any>).model_provider, 'relquay');
  await providers.activate('codex', null);
  const off = parse(await codexText()) as Record<string, any>; assert.equal(off.model_provider, undefined); assert.equal(off.model, undefined);
  await providers.activate('codex', list.items[0].id);
  const on = parse(await codexText()) as Record<string, any>; assert.equal(on.model_providers.relquay.experimental_bearer_token, 'tok-abcd'); assert.equal(on.model, 'step-5');
});

test('Codex connectivity test uses the responses endpoint with a bearer token', async () => {
  const { providers, calls } = await setup(() => ({}));
  const result = await providers.test('codex', undefined, { ...form, authHeader: 'x-api-key' });
  assert.equal(result.ok, true); assert.equal(calls[0].url, 'https://api.example.com/v1/responses');
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer sk-secret-1234');
});

test('context windows are read from model lists and applied to both agents', async () => {
  assert.deepEqual(modelWindows({ data: [{ id: 'a', context_length: 131072 }, { id: 'b', max_model_len: '32768' }, { id: 'c' }, { id: 'd', top_provider: { context_length: 200000 } }, 'e'] }), { a: 131072, b: 32768, d: 200000 });
  const { providers, settings, codexText } = await setup();
  const claude = await providers.upsert('claude', undefined, { ...form, models: ['glm-air'], windows: { 'glm-4.6': 200000, 'glm-air': 128000, stale: 64000 } });
  assert.deepEqual(claude.windows, { 'glm-4.6': 200000, 'glm-air': 128000 });
  await providers.activate('claude', claude.id); assert.equal((await settings()).env.CLAUDE_CODE_MAX_CONTEXT_TOKENS, '200000');
  await providers.activate('claude', null); assert.deepEqual((await settings()).env, { KEEP: '1' });
  const codex = await providers.upsert('codex', undefined, { ...form, mainModel: 'step-5', windows: { 'step-5': 128000 } }), original = await codexText();
  await providers.activate('codex', codex.id); assert.match(await codexText(), /^model_context_window = 128000$/m);
  await providers.activate('codex', null); assert.equal(await codexText(), original);
});

test('an existing Codex context window is set aside while a provider with its own window is active', () => {
  const text = 'model = "gpt-5"\nmodel_context_window = 400000\n\n[tui]\nscreen = true\n';
  const item = { ...form, id: 'x', authHeader: 'bearer' as const, opusModel: '', sonnetModel: '', haikuModel: '', mainModel: 'step-5', windows: { 'step-5': 128000 } };
  const on = codexConfig(text, item);
  assert.equal(on.match(/^model_context_window/gm)?.length, 1); assert.match(on, /^# relquay-off: model_context_window = 400000$/m);
  assert.equal(codexConfig(on), text);
  assert.match(codexConfig(text, { ...item, windows: {} }), /^model_context_window = 400000$/m);
});
