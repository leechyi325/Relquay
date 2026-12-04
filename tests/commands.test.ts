import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.ts';
import { ClaudeCommands } from '../server/claude-commands.ts';
import { classifyCodexSkills, classifyCommands, groupCommands, searchCommands, triggerOf, type CodexSkill, type RawCommand } from '../shared/commands.ts';

// 形状取自真实的 Claude Code supportedCommands() 输出。
const raw: RawCommand[] = [
  { name: 'compact', description: 'Free up context by summarizing', argumentHint: '<instructions>', builtin: true },
  { name: '__remote-workflow', description: 'internal', builtin: true },
  { name: 'grill-me', description: 'A relentless interview. (user)', argumentHint: '' },
  { name: 'my-proj-skill', description: 'Project skill demo (project)', argumentHint: '[topic]' },
  { name: 'pdf', description: 'Use this skill for PDF files' },
  { name: 'academic-research-skills:ars-full', description: '(academic-research-skills) ARS full pipeline', aliases: ['ars-full'] },
  { name: 'academic-research-skills:academic-paper', description: '(academic-research-skills) Paper writing pipeline' },
  { name: 'lemo-opuscar:lemo-opuscar', description: '(lemo-opuscar) Make a film in code' },
  { name: 'dup', description: 'plain', argumentHint: '' },
  { name: 'dup', description: 'builtin wins', builtin: true }
];

test('commands are classified by source and lose their source markers', () => {
  const list = classifyCommands(raw), by = (name: string) => list.find(item => item.name === name)!;
  assert.equal(list.some(item => item.name.startsWith('__')), false, 'internal commands are hidden');
  assert.deepEqual([by('compact').source, by('grill-me').source, by('my-proj-skill').source, by('pdf').source], ['builtin', 'user', 'project', 'bundled']);
  assert.equal(by('grill-me').description, 'A relentless interview.');
  assert.equal(by('my-proj-skill').description, 'Project skill demo'); assert.equal(by('my-proj-skill').hint, '[topic]');
  const plugin = by('academic-research-skills:ars-full');
  assert.equal(plugin.source, 'plugin'); assert.equal(plugin.plugin, 'academic-research-skills');
  assert.equal(plugin.description, 'ARS full pipeline'); assert.deepEqual(plugin.aliases, ['ars-full']);
  assert.equal(by('dup').source, 'builtin', 'a builtin row wins over a same-named row, as in Claude Code');
  assert.equal(classifyCommands([{ name: '' }, null as never, { name: 'x' }]).length, 1);
});

test('search matches names, aliases, plugin-less short names and descriptions in that order', () => {
  const list = classifyCommands(raw);
  assert.equal(searchCommands(list, 'ars-f')[0].name, 'academic-research-skills:ars-full', 'alias and short name');
  assert.equal(searchCommands(list, '/ARS')[0].name, 'academic-research-skills:ars-full', 'leading slash and case are ignored');
  assert.equal(searchCommands(list, 'paper')[0].name, 'academic-research-skills:academic-paper');
  assert.deepEqual(searchCommands(list, 'film').map(item => item.name), ['lemo-opuscar:lemo-opuscar'], 'description match');
  assert.deepEqual(searchCommands(list, 'film', 6, 2), [], 'the slash menu only looks at names');
  assert.equal(searchCommands(list, 'zzzz').length, 0);
  assert.equal(searchCommands(list, '', 6, 2).length, 6, 'a bare slash lists commands');
  assert.equal(searchCommands(list, 'a').length > searchCommands(list, 'a', 2).length, true);
});

test('groups put the common commands first, then own skills and plugins, and give every plugin its own section', () => {
  const groups = groupCommands(classifyCommands(raw));
  assert.deepEqual(groups.map(group => group.id), ['builtin', 'mine', 'plugin:academic-research-skills', 'plugin:lemo-opuscar', 'bundled']);
  assert.deepEqual(groups[1].items.map(item => item.name), ['grill-me', 'my-proj-skill']);
  assert.equal(groups[2].items.length, 2); assert.deepEqual(groups.map(group => group.label), ['常用', '我的', 'academic-research-skills', 'lemo-opuscar', '附带']);
  assert.deepEqual(groupCommands([]), []);
});

test('command loading merges concurrent calls, reuses fresh results and survives a failed refresh', async () => {
  let calls = 0, fail = false, time = 0;
  const loader = async () => { calls++; await new Promise(resolve => setTimeout(resolve, 20)); if (fail) throw new Error('boom'); return [{ name: 'x' + calls, description: '' }]; };
  const commands = new ClaudeCommands(loader, 1000, () => time);
  const [a, b] = await Promise.all([commands.list('/p'), commands.list('/p')]);
  assert.equal(calls, 1); assert.equal(a, b);
  time = 500; await commands.list('/p'); assert.equal(calls, 1, 'fresh result is reused');
  assert.equal((await commands.list('/other')).length, 1); assert.equal(calls, 2, 'the cache is per directory');
  time = 2000; fail = true;
  assert.equal((await commands.list('/p'))[0].name, 'x1', 'a failed refresh falls back to the last result');
  await assert.rejects(new ClaudeCommands(loader, 0).list('/never-loaded'), /命令列表/);
});

test('conversation commands come from the agent in the session folder: Claude Code commands and Codex skills', async t => {
  const f = await fixture(); t.after(f.close);
  const created = await (await f.call('/api/conversations', { method: 'POST', body: JSON.stringify({ provider: 'claude', projectName: 'demo', cwd: { root: 'project', path: '' } }) })).json() as { sessionId: string; projectPath: string };
  const response = await f.call(`/api/conversations/${created.sessionId}/commands`);
  assert.equal(response.status, 200); assert.equal(response.headers.get('cache-control'), 'no-store');
  const list = await response.json() as { name: string; source: string; plugin?: string }[];
  assert.deepEqual(list.map(item => item.source), ['builtin', 'user', 'project', 'plugin']);
  assert.equal(list[3].plugin, 'demo');
  assert.deepEqual(f.commandCalls, [created.projectPath], 'the list is read for the conversation folder, never a client-supplied path');
  assert.equal((await fetch(f.base + `/api/conversations/${created.sessionId}/commands`)).status, 401);
  const codex = await (await f.call('/api/conversations', { method: 'POST', body: JSON.stringify({ provider: 'codex', projectName: 'demo', cwd: { root: 'project', path: '' } }) })).json() as { sessionId: string };
  const skills = await (await f.call(`/api/conversations/${codex.sessionId}/commands`)).json() as { name: string; source: string; trigger: string }[];
  assert.deepEqual(skills.map(item => item.name), ['imagegen', 'my-skill', 'repo-skill', 'demo:paper'], 'disabled skills are not offered');
  assert.deepEqual(skills.map(item => item.trigger), ['$', '$', '$', '$']);
  assert.equal(f.commandCalls.length, 1, 'Codex skills do not go through Claude Code');
});

const codexRaw: CodexSkill[] = [
  { name: 'imagegen', description: 'Generate or edit raster images when the task benefits', scope: 'system', enabled: true, pluginId: null, interface: { displayName: 'Image Gen', shortDescription: 'Generate or edit images' } },
  { name: 'my-skill', description: 'Mine', scope: 'user', enabled: true, pluginId: null },
  { name: 'repo-skill', description: 'Repo only', scope: 'repo', enabled: true, pluginId: null },
  { name: 'off', description: 'Disabled', scope: 'user', enabled: false, pluginId: null },
  { name: 'paper', description: 'Plugin skill', scope: 'user', enabled: true, pluginId: 'demo@market' },
  { name: 'my-skill', description: 'duplicate', scope: 'repo', enabled: true, pluginId: null }
];
test('Codex skills are invoked with $, grouped like Claude ones and searchable by display name', () => {
  const list = classifyCodexSkills(codexRaw), by = (name: string) => list.find(item => item.name === name)!;
  assert.deepEqual(list.map(item => item.name), ['imagegen', 'my-skill', 'repo-skill', 'paper'], 'disabled and duplicate rows are dropped');
  assert.ok(list.every(item => triggerOf(item) === '$'));
  assert.deepEqual([by('imagegen').source, by('my-skill').source, by('repo-skill').source, by('paper').source], ['bundled', 'user', 'project', 'plugin']);
  assert.equal(by('paper').plugin, 'demo');
  assert.equal(by('imagegen').description, 'Generate or edit images', 'the short interface description is preferred');
  assert.equal(searchCommands(list, 'image gen')[0].name, 'imagegen', 'display name');
  assert.equal(searchCommands(list, '$my')[0].name, 'my-skill', 'a leading $ is ignored');
  assert.deepEqual(groupCommands(list, 'Codex').map(group => group.title), ['我的 Skills 与命令', '插件 · demo', 'Codex 附带']);
  assert.equal(triggerOf(classifyCommands(raw)[0]), '/');
});
