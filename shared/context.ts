// 上下文占用：当前这一轮对话在模型窗口里占了多少、由什么组成。
export type ContextKind = 'used' | 'free' | 'buffer' | 'deferred';
export type ContextCategory = { id: string; label: string; tokens: number; kind: ContextKind };
export type ContextItem = { name: string; tokens: number };
export type ContextBreakdown = {
  provider: 'claude' | 'codex'; model?: string; used: number; window?: number; categories: ContextCategory[];
  memoryFiles?: ContextItem[]; skills?: ContextItem[]; mcpTools?: ContextItem[]; updatedAt: string;
};
export type ContextSummary = { used?: number; window?: number };

const labels: Record<string, string> = {
  messages: '对话消息', system_prompt: '系统提示词', system_tools: '系统工具', skills: 'Skills 说明', mcp_tools: 'MCP 工具',
  mcp_instructions: 'MCP 说明', custom_agents: '自定义代理', memory_files: '记忆文件', autocompact_buffer: '自动压缩预留',
  compact_buffer: '压缩预留', free_space: '剩余空间', mcp_tools_deferred: '未载入的 MCP 工具', system_tools_deferred: '未载入的系统工具',
};
export const percentOf = (used: number | undefined, window: number | undefined) => used === undefined || !window ? undefined : Math.min(100, used / window * 100);

/** 图上的固定分段：颜色跟着类别走，某一项为零时其他项不换色。细项合并进“其他”，列表里仍逐项列出。 */
export type Segment = { slot: number; label: string; tokens: number };
const segments = {
  claude: [{ label: '对话消息', ids: ['messages'] }, { label: '系统工具', ids: ['system_tools'] }, { label: 'Skills', ids: ['skills'] }, { label: 'MCP', ids: ['mcp_tools', 'mcp_instructions'] }, { label: '其他', ids: [] as string[] }],
  codex: [{ label: '缓存命中', ids: ['cached_input'] }, { label: '新输入', ids: ['new_input'] }, { label: '输出', ids: ['output'] }],
};
/** 类别在图上的颜色序号（1 起）；没有单独列出的归到最后一段。 */
export function slotOf(provider: ContextBreakdown['provider'], id: string): number {
  const index = segments[provider].findIndex(segment => segment.ids.includes(id));
  return (index < 0 ? segments[provider].length - 1 : index) + 1;
}
export function contextSegments(breakdown: ContextBreakdown): Segment[] {
  return segments[breakdown.provider].map((segment, index) => ({ slot: index + 1, label: segment.label, tokens: breakdown.categories.filter(item => item.kind === 'used' && slotOf(breakdown.provider, item.id) === index + 1).reduce((sum, item) => sum + item.tokens, 0) })).filter(segment => segment.tokens > 0);
}

const number = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
const list = (value: unknown) => (Array.isArray(value) ? value : []) as Record<string, unknown>[];
const top = (items: ContextItem[]) => items.filter(item => item.tokens > 0).sort((a, b) => b.tokens - a.tokens).slice(0, 12);

/** Claude Code `getContextUsage()` 的返回值（只取用到的字段）。 */
export function claudeContext(value: unknown): ContextBreakdown {
  const raw = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(raw.categories)) throw new Error('Claude Code 未返回上下文明细');
  const categories = list(raw.categories).map(item => {
    const id = typeof item.id === 'string' ? item.id : String(item.name ?? 'other');
    const kind: ContextKind = item.kind === 'free' || item.kind === 'buffer' || item.kind === 'deferred' ? item.kind : item.isDeferred ? 'deferred' : id === 'free_space' ? 'free' : id.endsWith('_buffer') ? 'buffer' : 'used';
    return { id, label: labels[id] ?? String(item.name ?? id), tokens: number(item.tokens), kind };
  }).filter(item => item.tokens > 0);
  const skills = ((raw.skills ?? {}) as Record<string, unknown>).skillFrontmatter;
  return {
    provider: 'claude', model: typeof raw.model === 'string' ? raw.model : undefined, used: number(raw.totalTokens), window: number(raw.maxTokens) || undefined, categories,
    memoryFiles: top(list(raw.memoryFiles).map(item => ({ name: String(item.path ?? ''), tokens: number(item.tokens) }))),
    skills: top(list(skills).map(item => ({ name: String(item.name ?? ''), tokens: number(item.tokens) }))),
    mcpTools: top(list(raw.mcpTools).filter(item => item.isLoaded !== false).map(item => ({ name: `${item.serverName} · ${item.name}`, tokens: number(item.tokens) }))),
    updatedAt: new Date().toISOString(),
  };
}

/** Codex 只报告最近一次调用的用量和窗口大小，没有按组成部分的明细。 */
export function codexContext(info: unknown, model?: string, updatedAt = new Date().toISOString()): ContextBreakdown {
  const raw = (info ?? {}) as Record<string, unknown>, last = (raw.last_token_usage ?? {}) as Record<string, unknown>;
  const input = number(last.input_tokens), cached = Math.min(input, number(last.cached_input_tokens)), output = number(last.output_tokens);
  const used = number(last.total_tokens) || input + output, window = number(raw.model_context_window) || undefined;
  const rows: ContextCategory[] = [
    { id: 'cached_input', label: '缓存命中的输入', tokens: cached, kind: 'used' },
    { id: 'new_input', label: '新的输入', tokens: input - cached, kind: 'used' },
    { id: 'output', label: '最近一次输出', tokens: output, kind: 'used' },
    { id: 'free_space', label: '剩余空间', tokens: window ? Math.max(0, window - used) : 0, kind: 'free' },
  ];
  return { provider: 'codex', model, used, window, categories: rows.filter(item => item.tokens > 0), updatedAt };
}
