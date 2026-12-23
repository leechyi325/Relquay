import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture } from './helpers.ts';
import { TokenLedger, claudeRecords, codexRecords } from '../server/token-ledger.ts';
import { ClaudeContext, ModelWindows, codexThreadContext, codexWindow, lastClaudeModel, claudeTranscript } from '../server/context.ts';
import { aggregate, costOf, hitRate, pricingSchema, totalTokens, type TokenStats, type UsageRecord } from '../shared/token-stats.ts';
import { claudeContext, contextSegments, modelWindow, parseWindow, slotOf, windowText, withWindow, type ContextBreakdown } from '../shared/context.ts';

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'rq-ledger-'));
const write = (file: string, rows: unknown[]) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, rows.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n') + '\n'); };
const claudeLine = (id: string, at: string, output: number, model = 'claude-test', hour = 0) => ({ type: 'assistant', uuid: id + output, timestamp: at, cwd: '/tmp', message: { id, model, usage: { input_tokens: 2, output_tokens: output, cache_read_input_tokens: 100, cache_creation_input_tokens: 30, cache_creation: { ephemeral_1h_input_tokens: hour, ephemeral_5m_input_tokens: 30 - hour } } } });
const codexUsage = (input: number, cached: number, output: number) => ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, total_tokens: input + output });

test('claude records keep the final line of each message, split cache writes by lifetime and skip synthetic rows', async () => {
  const file = path.join(temp(), 'a.jsonl');
  write(file, [claudeLine('m1', '2026-12-01T01:00:00Z', 10), claudeLine('m1', '2026-12-01T01:00:01Z', 40, 'claude-test', 20), claudeLine('m2', '2026-12-01T02:00:00Z', 5, '<synthetic>'), { type: 'user', message: { usage: {} } }, '{"usage":']);
  const records = await claudeRecords(file);
  assert.equal(records.length, 1);
  assert.deepEqual([records[0].input, records[0].output, records[0].cacheRead, records[0].cacheWrite, records[0].cacheWrite1h], [2, 40, 100, 10, 20]);
});

test('codex records separate cached input and fall back to cumulative deltas for older files', async () => {
  const root = temp(), modern = path.join(root, 'rollout-new.jsonl'), old = path.join(root, 'rollout-old.jsonl');
  const context = { type: 'turn_context', timestamp: '2026-12-01T00:00:00Z', payload: { model: 'gpt-test' } };
  const count = (at: string, total: ReturnType<typeof codexUsage>) => ({ type: 'event_msg', timestamp: at, payload: { type: 'token_count', info: { total_token_usage: total, last_token_usage: total } } });
  write(modern, [context, { type: 'token_usage_record', timestamp: '2026-12-01T00:00:02Z', payload: { response_id: 'r1', usage: codexUsage(100, 60, 7) } }, count('2026-12-01T00:00:02Z', codexUsage(100, 60, 7))]);
  const [record, ...rest] = await codexRecords(modern);
  assert.equal(rest.length, 0, 'the matching token_count is not counted again');
  assert.deepEqual([record.model, record.input, record.cacheRead, record.output], ['gpt-test', 40, 60, 7]);
  write(old, [context, count('2026-12-01T01:00:00Z', codexUsage(100, 60, 7)), count('2026-12-01T01:00:01Z', codexUsage(100, 60, 7)), count('2026-12-01T01:01:00Z', codexUsage(250, 180, 20))]);
  const legacy = await codexRecords(old);
  assert.deepEqual(legacy.map(item => [item.input, item.cacheRead, item.output]), [[40, 60, 7], [30, 120, 13]]);
});

test('the ledger counts each call once and keeps usage after the transcript is cleaned up', async () => {
  const root = temp(), state = path.join(root, 'state'), claude = path.join(root, 'projects'), codex = path.join(root, 'sessions');
  const file = path.join(claude, 'demo', 'a.jsonl');
  write(file, [claudeLine('m1', '2026-12-01T01:00:00Z', 10)]);
  write(path.join(claude, 'demo', 'a', 'subagents', 'agent-1.jsonl'), [claudeLine('m2', '2026-12-01T01:00:00Z', 3)]);
  const ledger = new TokenLedger(state, claude, [codex]);
  await ledger.refresh();
  assert.equal([...ledger.all()].length, 2, 'subagent transcripts are included');
  fs.appendFileSync(file, JSON.stringify(claudeLine('m1', '2026-12-01T01:00:00Z', 55)) + '\n');
  await ledger.refresh();
  assert.equal([...ledger.all()].reduce((sum, item) => sum + item.output, 0), 58, 'a later line replaces the earlier one');
  fs.rmSync(claude, { recursive: true });
  const reopened = new TokenLedger(state, claude, [codex]);
  await reopened.refresh();
  assert.equal([...reopened.all()].reduce((sum, item) => sum + item.output, 0), 58);
  assert.equal(fs.statSync(path.join(state, 'token-ledger.jsonl')).mode & 0o077, 0);
});

const record = (at: string, patch: Partial<UsageRecord> = {}): UsageRecord => ({ id: at + JSON.stringify(patch), at: Date.parse(at), provider: 'claude', model: 'm', input: 1_000_000, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, ...patch });

test('unpriced tokens are reported rather than counted as free, and 1h writes fall back to the write price', () => {
  assert.deepEqual(costOf(record('2026-12-01T00:00:00Z', { output: 500_000, cacheWrite1h: 1_000_000 }), { input: 3, cacheWrite: 4 }), { cost: 7, unpriced: 500_000 });
  assert.deepEqual(costOf(record('2026-12-01T00:00:00Z'), undefined), { cost: 0, unpriced: 1_000_000 });
  assert.equal(costOf(record('2026-12-01T00:00:00Z'), { input: 0 }).unpriced, 0, 'a zero price is a price');
  assert.equal(hitRate(record('2026-12-01T00:00:00Z', { cacheRead: 3_000_000 })), 0.75);
  assert.equal(pricingSchema.safeParse({ models: { m: { input: -1 } } }).success, false);
});

test('aggregation uses the viewer time zone, fills empty days and switches long ranges to months', () => {
  const now = Date.parse('2026-12-04T02:00:00Z'), pricing = pricingSchema.parse({ currency: '¥', models: { m: { input: 2 } } });
  const records = [record('2026-12-03T17:00:00Z'), record('2026-12-03T01:00:00Z', { model: 'n', provider: 'codex' }), record('2026-08-01T00:00:00Z')];
  const today = aggregate(records, pricing, { range: 'today', timeZone: 'Asia/Shanghai', now });
  assert.equal(today.totals.calls, 1, '17:00 UTC already belongs to the 4th in Shanghai');
  assert.equal(aggregate(records, pricing, { range: 'today', timeZone: 'UTC', now }).totals.calls, 0);
  const week = aggregate(records, pricing, { range: '7d', timeZone: 'UTC', now });
  assert.equal(week.periods.length, 7); assert.equal(week.totals.calls, 2);
  assert.equal(week.totals.cost, 2); assert.equal(week.totals.unpriced, 1_000_000);
  assert.equal(totalTokens(week.totals), 2_000_000);
  assert.deepEqual(week.knownModels.map(item => item.model), ['m', 'n']);
  const all = aggregate(records, pricing, { range: 'all', timeZone: 'UTC', now });
  assert.equal(all.unit, 'month'); assert.equal(all.periods[0].date, '2026-08'); assert.equal(all.periods.length, 5); assert.equal(all.since, '2026-08-01');
  assert.equal(aggregate(records, pricing, { range: 'all', timeZone: 'UTC', provider: 'codex', now }).totals.calls, 1);
});

test('context breakdown keeps a fixed colour per category and leaves deferred tools out of the window', () => {
  const breakdown = claudeContext({ totalTokens: 30, maxTokens: 100, model: 'x', categories: [{ id: 'messages', tokens: 10, kind: 'used' }, { id: 'system_prompt', tokens: 20, kind: 'used' }, { id: 'system_tools_deferred', tokens: 50, kind: 'deferred' }, { id: 'free_space', tokens: 70, kind: 'free' }] });
  assert.deepEqual(contextSegments(breakdown).map(item => [item.slot, item.tokens]), [[1, 10], [5, 20]]);
  assert.equal(slotOf('claude', 'mcp_instructions'), 4);
  assert.equal(breakdown.categories[1].label, '系统提示词');
  assert.throws(() => claudeContext({}));
});

test('codex context and renamed claude transcripts are found from their files', async () => {
  const root = temp();
  write(path.join(root, 'sessions/2026/rollout-x-thread-1.jsonl'), [{ type: 'turn_context', payload: { model: 'gpt-test' } }, { type: 'event_msg', timestamp: '2026-12-01T00:00:00Z', payload: { type: 'token_count', info: { last_token_usage: codexUsage(900, 600, 100), model_context_window: 4000 } } }]);
  const found = (await codexThreadContext([path.join(root, 'sessions')], 'thread-1'))!;
  assert.deepEqual([found.used, found.window, found.model], [1000, 4000, 'gpt-test']);
  assert.deepEqual(contextSegments(found).map(item => item.tokens), [600, 300, 100]);
  assert.equal(await codexThreadContext([path.join(root, 'sessions')], '../x'), null);
  const native = path.join(root, 'projects/p/native-id.jsonl'); write(native, [claudeLine('m1', '2026-12-01T00:00:00Z', 1)]);
  assert.equal(await claudeTranscript('app-id', () => native, path.join(root, 'projects')), native);
  assert.equal(await claudeTranscript('native-id', () => undefined, path.join(root, 'projects')), native);
  let calls = 0;
  const reader = new ClaudeContext(async input => { calls++; assert.deepEqual(input, { cwd: '/tmp', sessionId: 'native-id' }); return { totalTokens: 1, categories: [] }; });
  await reader.read(native, root); await reader.read(native, root);
  assert.equal(calls, 1, 'an unchanged transcript reuses the last breakdown');
  const windows = new ClaudeContext(async () => { calls++; return { totalTokens: 200, maxTokens: 1000000, categories: [] }; });
  assert.deepEqual(await windows.summary(native, root, async () => 1), { used: 200, window: 1000000 });
  fs.appendFileSync(native, '\n');
  assert.deepEqual(await windows.summary(native, root, async () => 300), { used: 300, window: 1000000 }, 'a changed transcript reuses the window without starting another process');
  assert.equal(calls, 2);
});

test('usage statistics, prices and context are served to the signed-in owner only', async t => {
  const f = await fixture(); t.after(f.close);
  const now = new Date().toISOString();
  const created = await (await f.call('/api/conversations', { method: 'POST', body: JSON.stringify({ provider: 'claude', projectName: 'demo', cwd: { root: 'project', path: '' } }) })).json() as { sessionId: string };
  const empty = await (await f.call(`/api/conversations/${created.sessionId}/context`)).json() as { breakdown: ContextBreakdown | null };
  assert.equal(empty.breakdown, null); assert.equal(f.contextCalls.length, 0, 'nothing is started for a session without a transcript');
  const file = path.join(f.claudeDirectory, 'projects', 'demo', 'native.jsonl');
  write(file, [claudeLine('m1', now, 10)]); f.transcripts.set(created.sessionId, file);
  const context = await (await f.call(`/api/conversations/${created.sessionId}/context`)).json() as { breakdown: ContextBreakdown };
  assert.equal(context.breakdown.used, 46000); assert.equal(f.contextCalls[0].sessionId, 'native');
  assert.deepEqual(await (await f.call(`/api/conversations/${created.sessionId}/context/summary`)).json(), { used: 46000, window: 200000 });
  const totals = await (await f.call(`/api/usage/sessions/${created.sessionId}`)).json() as { cumulative: { outputTokens: number } };
  assert.equal(totals.cumulative.outputTokens, 10, 'cumulative usage follows the renamed transcript');

  const saved = await f.call('/api/usage/prices', { method: 'PUT', body: JSON.stringify({ currency: '¥', models: { 'claude-test': { input: 1, output: 1000000, cacheRead: 0, cacheWrite: 0 } } }) });
  assert.equal(saved.status, 200);
  assert.equal((await f.call('/api/usage/prices', { method: 'PUT', body: JSON.stringify({ models: { x: { input: 'free' } } }) })).status, 400);
  const response = await f.call('/api/usage/stats?range=7d&timeZone=Asia%2FShanghai');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const stats = await response.json() as TokenStats;
  assert.equal(stats.totals.output, 10); assert.equal(stats.currency, '¥'); assert.equal(Math.round(stats.totals.cost), 10);
  assert.equal((await f.call('/api/usage/stats?timeZone=Nowhere%2FCity')).status, 400);
  for (const url of ['/api/usage/stats', '/api/usage/prices', `/api/conversations/${created.sessionId}/context`]) assert.equal((await fetch(f.base + url)).status, 401);
});

test('the context window follows the model, not a fixed 1M default', async () => {
  assert.equal(modelWindow('claude', 'claude-opus-5-6', 1_000_000), 1_000_000);
  assert.equal(modelWindow('claude', 'claude-haiku-4-5', 200_000), 200_000);
  assert.equal(modelWindow('claude', 'glm-4.6', 1_000_000), undefined, 'the assumed window of an unrecognized model is not a fact');
  assert.equal(modelWindow('claude', 'glm-4.6', 128_000), 128_000, 'an explicitly configured window is');
  assert.equal(modelWindow('claude', 'glm-4.6[1m]', 1_000_000, { 'glm-4.6': 200_000 }), 200_000);
  assert.equal(modelWindow('codex', 'step-5', 258_400), undefined); assert.equal(modelWindow('codex', 'gpt-6-luna', 258_400), 258_400);
  assert.deepEqual(['128k', '1M', '200,000', '0.5m', 'abc', '12'].map(parseWindow), [128000, 1000000, 200000, 500000, undefined, undefined]);
  assert.deepEqual([128000, 1000000, 131072, undefined].map(windowText), ['128K', '1M', '131072', '']);
  const data = claudeContext({ model: 'glm', totalTokens: 50000, maxTokens: 1000000, categories: [{ id: 'messages', tokens: 50000 }, { id: 'autocompact_buffer', tokens: 33000 }, { id: 'free_space', tokens: 917000 }] });
  assert.deepEqual(withWindow(data, 128000).categories.map(item => [item.id, item.tokens]), [['messages', 50000], ['autocompact_buffer', 33000], ['free_space', 45000]]);
  assert.deepEqual(withWindow(data, undefined).categories.map(item => item.id), ['messages']);

  const root = temp(), file = path.join(root, 'p/s.jsonl');
  write(file, [claudeLine('m1', '2026-12-01T00:00:00Z', 1, 'claude-opus-5-6'), claudeLine('m2', '2026-12-01T00:00:01Z', 1, '<synthetic>'), { ...claudeLine('m3', '2026-12-01T00:00:02Z', 1, 'claude-side'), isSidechain: true }]);
  assert.equal(await lastClaudeModel(file), 'claude-opus-5-6');
  const asked: (string | undefined)[] = [];
  const reader = new ClaudeContext(async ({ model }) => { asked.push(model); return { model: model ?? 'claude-opus-5-6', totalTokens: 200, maxTokens: model === 'claude-haiku-4-5' ? 200000 : 1000000, categories: [] }; });
  const latest = async () => 300;
  assert.equal((await reader.summary(file, root, latest)).window, 1000000);
  assert.equal((await reader.summary(file, root, latest, { model: 'claude-haiku-4-5' })).window, 200000, 'picking another model asks again');
  assert.equal((await reader.summary(file, root, latest, { model: 'glm-4.6' })).window, undefined);
  assert.equal((await reader.summary(file, root, latest, { model: 'glm-4.6', windows: { 'glm-4.6': 128000 } })).window, 128000);
  await reader.summary(file, root, latest, { model: 'glm-4.6', windows: { 'glm-4.6': 128000 } });
  assert.deepEqual(asked, [undefined, 'claude-haiku-4-5', 'glm-4.6', 'glm-4.6']);

  fs.writeFileSync(path.join(root, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-large', context_window: 1000000, effective_context_window_percent: 95 }] }));
  const thread: ContextBreakdown = { provider: 'codex', model: 'gpt-6-luna', used: 1000, window: 258400, categories: [], updatedAt: '' };
  assert.equal((await codexWindow(thread, {}, root)).window, 258400);
  assert.equal((await codexWindow(thread, { model: 'gpt-large' }, root)).window, 950000);
  assert.equal((await codexWindow({ ...thread, model: 'step-5' }, { windows: { 'step-5': 128000 } }, root)).window, 128000);
});

test('the context endpoint uses the model saved for the conversation', async t => {
  const f = await fixture(); t.after(f.close);
  const { sessionId } = await (await f.call('/api/conversations', { method: 'POST', body: JSON.stringify({ provider: 'claude', projectName: 'demo', cwd: { root: 'project', path: '' } }) })).json() as { sessionId: string };
  const file = path.join(f.claudeDirectory, 'projects', 'demo', 'picked.jsonl'); write(file, [claudeLine('m1', new Date().toISOString(), 10)]); f.transcripts.set(sessionId, file);
  const pick = (model: string) => f.call(`/api/conversations/${sessionId}/prefs`, { method: 'PUT', body: JSON.stringify({ model, effort: '' }) });
  const read = () => f.call(`/api/conversations/${sessionId}/context/summary`);
  await pick('haiku'); await read(); assert.equal(f.contextCalls.at(-1)?.model, 'haiku');
  await pick('left-over-model'); await read(); assert.equal(f.contextCalls.at(-1)?.model, undefined, 'a model of an inactive provider is ignored');
});

test('every model in the picker is labelled with its measured window', async t => {
  let calls = 0; const windows = new ModelWindows(async (_cwd, models) => { calls++; return calls === 1 ? {} : Object.fromEntries(models.map(id => [id, 200000])); });
  assert.deepEqual(await windows.read('/', ['opus']), {}); assert.deepEqual(await windows.read('/', ['opus']), { opus: 200000 }, 'an empty answer is not kept');
  await Promise.all([windows.read('/', ['opus']), windows.read('/', ['opus'])]); assert.equal(calls, 2);
  const f = await fixture(); t.after(f.close);
  const { models } = await (await f.call('/api/agents/claude/models')).json() as { models: { id: string }[] };
  const found = await (await f.call('/api/agents/claude/model-windows')).json() as { windows: Record<string, number> };
  assert.deepEqual(Object.keys(found.windows).sort(), models.map(item => item.id).sort());
});
