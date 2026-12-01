import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { CodexBridge } from '../server/codex.ts';
import { until } from './helpers.ts';

test('Codex stdio handshake, explicit approval/decline, durable history and resume', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-codex-test-'));
  const bridge = new CodexBridge(dir, process.execPath, [path.resolve('tests/codex-fixture.mjs')]);
  t.after(async () => { bridge.close(); await new Promise(r => setTimeout(r, 30)); await fs.rm(dir, { recursive: true, force: true }); });
  bridge.register('session-one', dir);
  await bridge.send('session-one', '检查命令');
  await until(() => bridge.approvals.size === 1);
  const event = [...bridge.approvals.values()][0].event;
  assert.equal(event.toolName, '执行命令');
  assert.equal(bridge.sessions.get('session-one')!.processing, true);
  assert.equal(bridge.approve(String(event.requestId), false), true);
  await until(() => !bridge.sessions.get('session-one')!.processing);
  assert.ok(bridge.history('session-one').messages.some(e => e.kind === 'text' && e.content === '已拒绝'));
  await bridge.send('session-one', '再次检查');
  await until(() => bridge.approvals.size === 1);
  bridge.approve(String([...bridge.approvals.values()][0].event.requestId), true);
  await until(() => !bridge.sessions.get('session-one')!.processing);
  assert.ok(bridge.history('session-one').messages.some(e => e.kind === 'text' && e.content === '已批准'));
  const restored = new CodexBridge(dir, process.execPath, [path.resolve('tests/codex-fixture.mjs')]);
  assert.equal(restored.sessions.get('session-one')!.threadId, 'fixture-thread');
  assert.ok(restored.history('session-one').messages.length >= 8);
  await restored.send('session-one', '恢复后继续');
  await until(() => restored.approvals.size === 1);
  await restored.abort('session-one');
  await until(() => !restored.sessions.get('session-one')!.processing);
  await restored.archive('session-one'); restored.remove('session-one');
  assert.equal(restored.has('session-one'), false);
  const deleted = new CodexBridge(dir, process.execPath, [path.resolve('tests/codex-fixture.mjs')]);
  assert.equal(deleted.has('session-one'), false); deleted.close();
  restored.close();
});

test('Codex /compact uses the native compaction request and refuses an empty thread', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-codex-compact-')), log = path.join(dir, 'frames.jsonl');
  const bridge = new CodexBridge(dir, process.execPath, [path.resolve('tests/codex-fixture.mjs'), log]);
  t.after(async () => { bridge.close(); await new Promise(r => setTimeout(r, 30)); await fs.rm(dir, { recursive: true, force: true }); });
  bridge.register('compact-one', dir);
  await assert.rejects(bridge.send('compact-one', '/compact'), /无需压缩/);
  await bridge.send('compact-one', '检查命令');
  await until(() => bridge.approvals.size === 1);
  bridge.approve(String([...bridge.approvals.values()][0].event.requestId), true);
  await until(() => !bridge.sessions.get('compact-one')!.processing);
  await bridge.send('compact-one', '/compact');
  await until(() => !bridge.sessions.get('compact-one')!.processing);
  const methods = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line).method);
  assert.equal(methods.filter(method => method === 'thread/compact/start').length, 1);
  assert.equal(methods.filter(method => method === 'turn/start').length, 1);
  assert.ok(bridge.history('compact-one').messages.some(e => e.kind === 'tool_use' && e.toolName === 'contextCompaction'));
});

test('Codex $skill mentions add the structured skill item once, and only for skills that exist', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cv-codex-skill-')), log = path.join(dir, 'frames.jsonl');
  const bridge = new CodexBridge(dir, process.execPath, [path.resolve('tests/codex-fixture.mjs'), log]);
  t.after(async () => { bridge.close(); await new Promise(r => setTimeout(r, 30)); await fs.rm(dir, { recursive: true, force: true }); });
  bridge.register('skill-one', dir);
  const listed = await bridge.skills(dir);
  assert.deepEqual(listed.map(skill => skill.name), ['imagegen', 'my-skill', 'repo-skill', 'off-skill', 'demo:paper']);
  const run = async (text: string) => {
    await bridge.send('skill-one', text);
    await until(() => bridge.approvals.size === 1);
    bridge.approve(String([...bridge.approvals.values()][0].event.requestId), true);
    await until(() => !bridge.sessions.get('skill-one')!.processing);
  };
  await run('$imagegen 画一只猫，再用 $my-skill. 整理，$off-skill 与 $missing 不存在，价格 US$5 不是 skill');
  await run('$demo:paper 写摘要');
  await run('没有提到任何 skill');
  const turns = (await fs.readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).filter(frame => frame.method === 'turn/start').map(frame => frame.params.input);
  assert.deepEqual(turns[0].filter((item: { type: string }) => item.type === 'skill'), [
    { type: 'skill', name: 'imagegen', path: '/skills/.system/imagegen/SKILL.md' }, { type: 'skill', name: 'my-skill', path: '/skills/my-skill/SKILL.md' }
  ], 'trailing punctuation is ignored; disabled, unknown and $5 are not skills');
  assert.equal(turns[0][0].type, 'text'); assert.match(turns[0][0].text, /^\$imagegen/, 'the text keeps the $ mention, which is what makes Codex inject the skill');
  assert.deepEqual(turns[1].filter((item: { type: string }) => item.type === 'skill').map((item: { name: string }) => item.name), ['demo:paper']);
  assert.equal(turns[2].filter((item: { type: string }) => item.type === 'skill').length, 0);
});
