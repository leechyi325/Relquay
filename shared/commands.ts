// Claude Code 报告的斜杠命令：服务端归类，手机端分组、搜索。
export type RawCommand = { name: string; description?: string; argumentHint?: string; aliases?: string[]; builtin?: boolean };
/** builtin：Claude Code 自带命令；bundled：随 Claude Code 附带的 Skill；user/project：用户级与项目级的 Skill 或命令；plugin：插件提供。 */
export type CommandSource = 'builtin' | 'bundled' | 'user' | 'project' | 'plugin';
/** trigger：调用时写在名称前的符号。Claude Code 的 Skill 与命令是 "/"（缺省），Codex 的 Skill 是 "$"。 */
export type CommandTrigger = '/' | '$';
export type CommandEntry = { name: string; description: string; hint: string; aliases: string[]; source: CommandSource; plugin?: string; trigger?: CommandTrigger };
export const triggerOf = (entry: CommandEntry): CommandTrigger => entry.trigger ?? '/';

/** Codex App Server `skills/list` 返回的一项（只取用到的字段）。 */
export type CodexSkill = { name: string; description?: string; shortDescription?: string; scope?: string; enabled?: boolean; pluginId?: string | null; interface?: { displayName?: string; shortDescription?: string } | null };
/** 已停用的 Skill 不列出；用户级、仓库级、系统与管理员内置、插件提供的分别对应 user / project / bundled / plugin。 */
export function classifyCodexSkills(raw: CodexSkill[]): CommandEntry[] {
  const seen = new Map<string, CommandEntry>();
  for (const item of raw) {
    if (!item || typeof item.name !== 'string' || !item.name || item.enabled === false || seen.has(item.name)) continue;
    const text = [item.interface?.shortDescription, item.shortDescription, item.description].find(value => typeof value === 'string' && value.trim())?.trim() ?? '';
    const plugin = typeof item.pluginId === 'string' && item.pluginId ? item.pluginId.split('@')[0] : undefined;
    const source: CommandSource = plugin ? 'plugin' : item.scope === 'user' ? 'user' : item.scope === 'repo' ? 'project' : 'bundled';
    const display = item.interface?.displayName?.trim();
    seen.set(item.name, { name: item.name, description: text, hint: '', aliases: display && display.toLowerCase() !== item.name.toLowerCase() ? [display] : [], source, trigger: '$', ...(plugin ? { plugin } : {}) });
  }
  return [...seen.values()];
}

/** 描述里的来源标记："(user)"、"(project)" 在末尾，"(插件名)" 在开头；去掉后只留下真正的说明。 */
export function classifyCommands(raw: RawCommand[]): CommandEntry[] {
  const seen = new Map<string, CommandEntry>();
  for (const item of raw) {
    if (!item || typeof item.name !== 'string' || !item.name || item.name.startsWith('__')) continue;
    let description = (item.description ?? '').trim(), source: CommandSource, plugin: string | undefined;
    const colon = item.name.indexOf(':');
    if (item.builtin) source = 'builtin';
    else if (colon > 0) { source = 'plugin'; plugin = item.name.slice(0, colon); description = description.replace(/^\([^)]*\)\s*/, ''); }
    else {
      const marker = /\s*\((user|project)\)$/.exec(description);
      if (marker) { source = marker[1] as 'user' | 'project'; description = description.slice(0, marker.index); } else source = 'bundled';
    }
    // 同名时 Claude Code 优先执行带 builtin 标记的那一行。
    const previous = seen.get(item.name);
    if (previous && (previous.source === 'builtin' || source !== 'builtin')) continue;
    seen.set(item.name, { name: item.name, description, hint: (item.argumentHint ?? '').trim(), aliases: Array.isArray(item.aliases) ? item.aliases.filter(alias => typeof alias === 'string') : [], source, ...(plugin ? { plugin } : {}) });
  }
  return [...seen.values()];
}

/** 命令名、别名以及去掉插件前缀后的短名，都可以作为输入 "/" 之后的检索词。 */
const names = (entry: CommandEntry) => [entry.name, ...entry.aliases, entry.name.slice(entry.name.indexOf(':') + 1)].map(value => value.toLowerCase());
/** 0 表示不匹配；名称前缀 > 名称包含 > 说明包含。 */
export function matchScore(entry: CommandEntry, query: string): number {
  const text = query.trim().replace(/^[/$]/, '').toLowerCase();
  if (!text) return 2;
  const candidates = names(entry);
  if (candidates.some(name => name === text)) return 4;
  if (candidates.some(name => name.startsWith(text))) return 3;
  if (candidates.some(name => name.includes(text))) return 2;
  return entry.description.toLowerCase().includes(text) ? 1 : 0;
}
/** minScore 为 2 时只看名称（输入 / 后的联想菜单），为 1 时连说明一起搜（面板里的搜索框）。 */
export function searchCommands(entries: CommandEntry[], query: string, limit = Infinity, minScore = 1): CommandEntry[] {
  return entries.map((entry, index) => ({ entry, index, score: matchScore(entry, query) })).filter(item => item.score >= minScore)
    .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, limit).map(item => item.entry);
}

export type CommandGroup = { id: string; title: string; label: string; items: CommandEntry[] };
/** 面板分组顺序：我的（用户与项目）→ 各插件 → 常用（自带）→ 代理附带 Skills。找 Skill 是主要用途，所以排在前面。 */
export function groupCommands(entries: CommandEntry[], agent = 'Claude Code'): CommandGroup[] {
  const plugins = new Map<string, CommandEntry[]>();
  for (const item of entries) if (item.source === 'plugin') plugins.set(item.plugin ?? '', [...(plugins.get(item.plugin ?? '') ?? []), item]);
  const of = (...sources: CommandEntry['source'][]) => entries.filter(item => sources.includes(item.source));
  return [
    { id: 'mine', title: '我的 Skills 与命令', label: '我的', items: of('user', 'project') },
    ...[...plugins].sort((a, b) => a[0].localeCompare(b[0])).map(([name, items]) => ({ id: 'plugin:' + name, title: '插件 · ' + name, label: name, items })),
    { id: 'builtin', title: '常用命令', label: '常用', items: of('builtin') },
    { id: 'bundled', title: agent + ' 附带', label: '附带', items: of('bundled') }
  ].filter(group => group.items.length > 0);
}
