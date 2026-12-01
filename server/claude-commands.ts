import { HttpError } from './files.ts';
import { classifyCommands, type CommandEntry, type RawCommand } from '../shared/commands.ts';

export type CommandLoader = (cwd: string) => Promise<RawCommand[]>;
type Query = (input: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => { supportedCommands(): Promise<RawCommand[]>; close(): void };

/**
 * 直接向 Claude Code 询问当前目录下有哪些斜杠命令：用户 Skill、项目 Skill、插件命令和自带命令都在其中，
 * 新装的 Skill 不需要任何适配。只启动进程读取清单，不发消息，不调用模型，也不消耗额度（约 0.6 秒）。
 */
export function sdkCommandLoader(sdkEntry: string, executable: () => string | undefined, timeout = 20000): CommandLoader {
  return async cwd => {
    const { query } = await import(sdkEntry) as { query: Query };
    let finish!: () => void; const done = new Promise<void>(resolve => { finish = resolve; });
    async function* prompt() { await done; }
    const path = executable(), session = query({ prompt: prompt(), options: { cwd, ...(path ? { pathToClaudeCodeExecutable: path } : {}), persistSession: false, settingSources: ['user', 'project', 'local'] } });
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([session.supportedCommands(), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('读取命令超时')), timeout); })]);
    } finally { clearTimeout(timer); finish(); session.close(); }
  };
}

export class ClaudeCommands {
  private cache = new Map<string, { at: number; data: CommandEntry[] }>();
  private pending = new Map<string, Promise<CommandEntry[]>>();
  /** ttl 只用来合并短时间内的重复请求（例如进入会话和打开面板几乎同时发生），不会让新装的 Skill 迟迟不出现。 */
  constructor(private load: CommandLoader, private ttl = 3000, private now = () => Date.now()) {}
  async list(cwd: string): Promise<CommandEntry[]> {
    const hit = this.cache.get(cwd);
    if (hit && this.now() - hit.at < this.ttl) return hit.data;
    let pending = this.pending.get(cwd);
    if (!pending) {
      pending = this.load(cwd).then(raw => { const data = classifyCommands(raw); this.cache.set(cwd, { at: this.now(), data }); return data; }).finally(() => this.pending.delete(cwd));
      this.pending.set(cwd, pending);
    }
    try { return await pending; }
    // 偶发失败时沿用上一次的结果，比一个空面板更有用。
    catch { if (hit) return hit.data; throw new HttpError(502, '暂时无法读取 Claude Code 的命令列表'); }
  }
}
