import { origin } from './api';
import type { FileLocation, Provider } from '../shared/protocol';

/** 记住上次用的代理和目录，新建会话时直接作为默认值，多数情况只需点一下“创建”。 */
type Start = { provider?: Provider; cwd?: FileLocation };
const key = () => 'relquay.start:' + origin;
export function lastStart(): Start {
  try { return JSON.parse(localStorage.getItem(key()) ?? '{}') as Start; } catch { return {}; }
}
export function rememberStart(provider: Provider, cwd: FileLocation) {
  try { localStorage.setItem(key(), JSON.stringify({ provider, cwd })); } catch { /* 记不住只是下次要重新选 */ }
}
