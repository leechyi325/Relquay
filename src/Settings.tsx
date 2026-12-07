import { useState } from 'react';
import { BarChart3, Bell, ChevronRight, FolderOpen, LogOut, Plug, Server } from 'lucide-react';
import { ProvidersSheet } from './Providers';
import { api, openManager, origin, post, saveToken } from './api';
import { Sheet, bytes } from './Files';
import { AgentMark, providerNames } from './Home';
import type { ThemeMode } from './theme';
import { appVersion, productName } from '../shared/config';
import { diskLevel, diskPercent, volumesOf } from '../shared/disks';
import type { Provider, ServerStatus } from '../shared/protocol';

type Props = { theme: ThemeMode; setTheme: (mode: ThemeMode) => void; status?: ServerStatus; close: () => void; usage: () => void; notifications: () => void; servers: () => void; agent: (provider: Provider) => void; signedOut: () => void; toast: (text: string) => void };

function Meter({ label, value, percent, level }: { label: string; value: string; percent: number; level?: string }) {
  return <div className="meter"><label>{label}<span>{value}</span></label><progress max={100} value={percent} className={level && level !== 'ok' ? level : undefined} aria-label={label + ' 占用'}/></div>;
}
export function SettingsSheet({ theme, setTheme, status, close, usage, notifications, servers, agent, signedOut, toast }: Props) {
  const [providers, setProviders] = useState(false);
  const volumes = status ? volumesOf(status) : [];
  const go = (next: () => void) => () => { close(); next(); };
  return <Sheet title="设置" close={close}>
    <div className="group"><button className="row" aria-label="管理与切换服务器" onClick={go(servers)}><Server size={20}/><span>{new URL(origin).hostname}{status && <small>{status.hostname}</small>}</span><i className={'dot' + (status?.cloudcli ? ' green' : '')}/><ChevronRight size={17}/></button></div>
    <div className="group meters settings-meters">
      <Meter label="内存" value={status ? `${bytes(status.memoryUsed)} / ${bytes(status.memoryTotal)}` : '—'} percent={status ? status.memoryUsed / status.memoryTotal * 100 : 0}/>
      <Meter label="CPU" value={status ? (status.cpu * 100).toFixed(0) + '%' : '—'} percent={(status?.cpu ?? 0) * 100}/>
      {volumes.map(volume => { const level = diskLevel(volume); return <div className="disk-meter" key={volume.label}><Meter label={'磁盘 · ' + volume.label} value={`剩 ${bytes(volume.free)} · 已用 ${diskPercent(volume)}%`} percent={diskPercent(volume)} level={level}/></div>; })}
    </div>
    <div className="group">
      <button className="row" onClick={go(usage)}><BarChart3 size={20}/><span>额度与 Token</span><ChevronRight size={17}/></button>
      <button className="row" onClick={go(notifications)}><Bell size={20}/><span>提醒</span><ChevronRight size={17}/></button>
      <button className="row" onClick={() => setProviders(true)}><Plug size={20}/><span>API 供应商</span><ChevronRight size={17}/></button>
      {(['claude', 'codex'] as const).map(id => <button key={id} className="row" onClick={go(() => agent(id))}><AgentMark provider={id}/><span>{providerNames[id]} 设置</span><ChevronRight size={17}/></button>)}
      <button className="row" onClick={async () => { try { const address = origin; const value = await post<{ url: string }>('/api/filebrowser-link', {}); await openManager(address + value.url); } catch (e) { toast(String(e)); } }}><FolderOpen size={20}/><span>高级文件管理</span><ChevronRight size={17}/></button>
    </div>
    <div className="segmented theme-picker" role="group" aria-label="外观主题">{([['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']] as const).map(([id, label]) => <button key={id} aria-pressed={theme === id} onClick={() => setTheme(id)}>{label}</button>)}</div>
    <div className="group"><button className="row danger-text" onClick={async () => { const address = origin; try { await api('/api/logout', { method: 'POST', body: '{}' }); } finally { await saveToken('', address); signedOut(); close(); } }}><LogOut size={20}/><span>退出登录</span></button></div>
    <p className="version-note">{productName} {appVersion}</p>
    {providers && <ProvidersSheet close={() => setProviders(false)} toast={toast}/>}
  </Sheet>;
}
