import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AgentConfigs } from '../server/agent-config.ts';
import { Providers, modelIds, pick } from '../server/providers.ts';

async function setup(responses: (url: string, init: RequestInit) => unknown = () => ({})) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'providers-')), claude = path.join(dir, 'claude'), state = path.join(dir, 'state');
  await fs.mkdir(claude); await fs.mkdir(state);
  await fs.writeFile(path.join(claude, 'settings.json'), JSON.stringify({ model: 'sonnet', env: { KEEP: '1' } }));
  const calls: { url: string; init: RequestInit }[] = [];
  const fetcher = (async (url: string, init: RequestInit) => { calls.push({ url, init }); const out = responses(url, init) as { status?: number; body?: unknown }; return new Response(JSON.stringify(out.body ?? out), { status: out.status ?? 200 }); }) as unknown as typeof fetch;
  const providers = new Providers(state, new AgentConfigs({ claude, codex: path.join(dir, 'codex') }), fetcher);
  const settings = async () => JSON.parse(await fs.readFile(path.join(claude, 'settings.json'), 'utf8'));
  return { providers, calls, settings, state };
}
const form = { name: '中转', baseUrl: 'https://api.example.com/', apiKey: 'sk-secret-1234', authHeader: 'bearer', models: [], mainModel: 'glm-4.6' };

test('json paths and model lists', () => {
  assert.equal(pick({ a: [{ b: 5 }] }, 'a[0].b'), 5);
  assert.deepEqual(modelIds({ data: [{ id: 'a' }, { id: 'b' }] }), ['a', 'b']);
  assert.deepEqual(modelIds({ result: { list: [{ model: 'x' }] } }, { url: '', extract: 'result.list', field: 'model' }), ['x']);
});

test('activating writes only the managed env keys and official login restores them', async () => {
  const { providers, settings } = await setup();
  const created = await providers.upsert(undefined, form);
  assert.equal(created.hasKey, true); assert.ok(!('apiKey' in created)); assert.equal(created.keyHint, '••••1234');
  await providers.activate(created.id);
  let value = await settings();
  assert.deepEqual(value.env, { KEEP: '1', ANTHROPIC_BASE_URL: 'https://api.example.com', ANTHROPIC_AUTH_TOKEN: 'sk-secret-1234', ANTHROPIC_MODEL: 'glm-4.6' });
  assert.equal(value.model, 'sonnet');
  await providers.activate(null);
  value = await settings(); assert.deepEqual(value.env, { KEEP: '1' });
  assert.equal((await providers.list()).active, null);
});

test('editing keeps the saved key when left blank and re-applies when active', async () => {
  const { providers, settings } = await setup();
  const created = await providers.upsert(undefined, form); await providers.activate(created.id);
  await providers.upsert(created.id, { ...form, apiKey: '', mainModel: 'glm-5' });
  const value = await settings(); assert.equal(value.env.ANTHROPIC_AUTH_TOKEN, 'sk-secret-1234'); assert.equal(value.env.ANTHROPIC_MODEL, 'glm-5');
  assert.equal((await providers.current())?.mainModel, 'glm-5');
  await providers.remove(created.id); assert.deepEqual((await settings()).env, { KEEP: '1' });
});

test('an existing custom endpoint in settings.json is adopted, not lost', async () => {
  const { providers, settings, state } = await setup();
  await fs.writeFile(path.join(path.dirname(state), 'claude', 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://old.example', ANTHROPIC_AUTH_TOKEN: 'tok-9999' } }));
  const list = await providers.list();
  assert.equal(list.items.length, 1); assert.equal(list.items[0].active, true); assert.equal(list.items[0].baseUrl, 'https://old.example');
  await providers.activate(null); assert.equal((await settings()).env, undefined);
  await providers.activate(list.items[0].id); assert.equal((await settings()).env.ANTHROPIC_AUTH_TOKEN, 'tok-9999');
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
  assert.deepEqual(await providers.fetchModels(undefined, form), { models: ['m1', 'm2'] });
  assert.equal(calls[0].url, 'https://api.example.com/v1/models'); assert.equal((calls[0].init.headers as Record<string, string>).Authorization, 'Bearer sk-secret-1234');
  const tested = await providers.test(undefined, form); assert.equal(tested.ok, true);
  const last = calls.at(-1)!; assert.equal(last.url, 'https://api.example.com/v1/messages'); assert.equal(JSON.parse(String(last.init.body)).model, 'glm-4.6');
  assert.deepEqual(await providers.fetchModels(undefined, { ...form, modelsApi: { url: '/custom/models', extract: 'result.list' } }), { models: ['c1'] });
  assert.equal((await providers.balance(undefined, { ...form, balanceApi: { url: 'https://billing.example/me', extract: 'data.balance', unit: '¥' } })).balance, '¥12.3457');
  const bad = await providers.test(undefined, { ...form, testApi: { url: '/bad' } }); assert.equal(bad.ok, false); assert.match(bad.message, /401.*invalid key/);
  await assert.rejects(providers.balance(undefined, form), /余额接口/);
  const keyed = await providers.fetchModels(undefined, { ...form, authHeader: 'x-api-key' }).then(() => calls.at(-1)!.init.headers as Record<string, string>);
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
