import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';
const send = value => process.stdout.write(JSON.stringify(value) + '\n');
createInterface({ input: process.stdin }).on('line', line => {
  const frame = JSON.parse(line);
  if (process.argv[2]) appendFileSync(process.argv[2], JSON.stringify(frame) + '\n');
  if (frame.method === 'initialize') send({ id: frame.id, result: {} });
  if (frame.method === 'account/rateLimits/read') send({ id: frame.id, result: { rateLimitsByLimitId: { codex: { limitName: 'Codex', primary: { usedPercent: 24, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 7200 }, secondary: { usedPercent: 53, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 5 * 86400 } } } } });
  if (frame.method === 'account/usage/read') send({ id: frame.id, result: { summary: { lifetimeTokens: 125000 }, dailyUsageBuckets: [{ startDate: '2026-10-25', tokens: 4500 }] } });
  if (frame.method === 'model/list') send({ id: frame.id, result: { data: [{ id: 'test', model: 'test-model', displayName: 'Test Model', isDefault: true, defaultReasoningEffort: 'medium', supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }], inputModalities: ['text', 'image'] }], nextCursor: null } });
  if (frame.method === 'skills/list') send({ id: frame.id, result: { data: [{ cwd: frame.params.cwds?.[0] ?? '', errors: [], skills: [
    { name: 'imagegen', description: 'Generate images', scope: 'system', enabled: true, pluginId: null, path: '/skills/.system/imagegen/SKILL.md', interface: { displayName: 'Image Gen', shortDescription: 'Make pictures' } },
    { name: 'my-skill', description: 'Mine', scope: 'user', enabled: true, pluginId: null, path: '/skills/my-skill/SKILL.md' },
    { name: 'repo-skill', description: 'Repo only', scope: 'repo', enabled: true, pluginId: null, path: '/repo/.agents/skills/repo-skill/SKILL.md' },
    { name: 'off-skill', description: 'Disabled', scope: 'user', enabled: false, pluginId: null, path: '/skills/off-skill/SKILL.md' },
    { name: 'demo:paper', description: 'Plugin skill', scope: 'user', enabled: true, pluginId: 'demo@market', path: '/plugins/demo/paper/SKILL.md' }
  ] }] } });
  if (frame.method === 'thread/start') {
    if (frame.params.approvalPolicy !== 'on-request' || frame.params.sandbox !== 'workspace-write') process.exit(3);
    send({ id: frame.id, result: { thread: { id: 'fixture-thread' } } });
  }
  if (frame.method === 'thread/resume') send({ id: frame.id, result: { thread: { id: 'fixture-thread' } } });
  if (frame.method === 'thread/archive') send({ id: frame.id, result: {} });
  if (frame.method === 'turn/start') {
    send({ id: frame.id, result: { turn: { id: 'fixture-turn' } } });
    send({ method: 'thread/tokenUsage/updated', params: { threadId: 'fixture-thread', tokenUsage: { total: { inputTokens: 1000, cachedInputTokens: 500, outputTokens: 250, reasoningOutputTokens: 100, totalTokens: 1250 }, modelContextWindow: 200000 } } });
    send({ method: 'turn/started', params: { threadId: 'fixture-thread', turn: { id: 'fixture-turn' } } });
    if (frame.params.input[0].text.includes('QUESTION_TEST')) send({ id: 'answer-question', method: 'item/tool/requestUserInput', params: { threadId: 'fixture-thread', turnId: 'fixture-turn', itemId: 'question-item', questions: [{ id: 'color', header: '配色', question: '使用哪种配色？', options: [{ label: '深蓝', description: '延续工作台颜色' }, { label: '绿色', description: '另一种配色' }] }] } });
    else send({ id: 'approve-command', method: 'item/commandExecution/requestApproval', params: { threadId: 'fixture-thread', turnId: 'fixture-turn', command: 'echo approved', cwd: '/fixture' } });
  }
  if (frame.id === 'approve-command' && frame.result) {
    const accepted = frame.result.decision === 'accept';
    send({ method: 'item/agentMessage/delta', params: { threadId: 'fixture-thread', itemId: 'reply', delta: accepted ? '已批准' : '已拒绝' } });
    send({ method: 'item/completed', params: { threadId: 'fixture-thread', item: { id: 'reply', type: 'agentMessage', text: accepted ? '已批准' : '已拒绝' } } });
    send({ method: 'turn/completed', params: { threadId: 'fixture-thread', turn: { status: 'completed' } } });
  }
  if (frame.id === 'answer-question' && frame.result) {
    send({ method: 'item/completed', params: { threadId: 'fixture-thread', item: { id: 'question-reply', type: 'agentMessage', text: JSON.stringify(frame.result.answers) } } });
    send({ method: 'turn/completed', params: { threadId: 'fixture-thread', turn: { status: 'completed' } } });
  }
  if (frame.method === 'thread/compact/start') {
    send({ id: frame.id, result: {} });
    send({ method: 'turn/started', params: { threadId: 'fixture-thread', turn: { id: 'compact-turn' } } });
    send({ method: 'item/started', params: { threadId: 'fixture-thread', item: { id: 'compaction', type: 'contextCompaction' } } });
    send({ method: 'item/completed', params: { threadId: 'fixture-thread', item: { id: 'compaction', type: 'contextCompaction' } } });
    send({ method: 'turn/completed', params: { threadId: 'fixture-thread', turn: { status: 'completed' } } });
  }
  if (frame.method === 'turn/interrupt') { send({ id: frame.id, result: {} }); send({ method: 'turn/completed', params: { threadId: 'fixture-thread', turn: { status: 'interrupted' } } }); }
});
