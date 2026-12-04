import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import type { ConfigFields } from '../shared/config-fields';

export function GuidedConfigFields({ provider, value, change, disabled }: { provider: 'claude' | 'codex'; value: ConfigFields; change: (value: ConfigFields) => void; disabled: boolean }) {
  const [show, setShow] = useState(false);
  const update = (patch: Partial<ConfigFields>) => change({ ...value, ...patch });
  const choices = (label: string, options: [string, string][], selected: string, pick: (id: string) => void) => <fieldset className="config-options" disabled={disabled}><legend>{label}</legend><div role="group" aria-label={label}>{options.map(([id, text]) => <button type="button" key={id} aria-pressed={id === selected} className={id === selected ? 'selected' : ''} onClick={() => pick(id)}>{text}</button>)}</div></fieldset>;
  return <div className="guided-config">
    {choices('连接方式', [['keep', '保留当前连接'], ['official', '官方登录'], ['custom', '自定义 API']], value.connection, id => update({ connection: id as ConfigFields['connection'] }))}
    
    
    {value.connection === 'custom' && <>
      {provider === 'codex' && <label className="field">服务商编号<input aria-label="服务商编号" disabled={disabled} value={value.providerId} onChange={e => update({ providerId: e.target.value, secret: '' })} autoCapitalize="off" spellCheck={false}/></label>}
      <label className="field">API 服务地址<input aria-label="API 服务地址" type="url" disabled={disabled} value={value.baseUrl} onChange={e => update({ baseUrl: e.target.value, secret: '' })} placeholder={provider === 'codex' ? 'https://api.example.com/v1' : 'https://api.example.com（不含 /v1/messages）'} autoCapitalize="off" spellCheck={false}/></label>
      {provider === 'codex' ? choices('密钥来源', [['inline', '填写 API Key'], ['env', '服务器环境变量']], value.credential, id => update({ credential: id as ConfigFields['credential'] })) : choices('鉴权方式', [['token', 'Bearer Token'], ['key', 'API Key']], value.claudeAuth, id => update({ claudeAuth: id as ConfigFields['claudeAuth'] }))}
      {provider === 'codex' && value.credential === 'env' ? <label className="field">环境变量名称<input aria-label="密钥环境变量" placeholder="OPENAI_API_KEY" value={value.envKey} onChange={e => update({ envKey: e.target.value })} disabled={disabled} autoCapitalize="off" spellCheck={false}/></label> : <label className="field">{provider === 'claude' && value.claudeAuth === 'token' ? 'Bearer Token' : 'API Key'}<span className="config-secret"><input aria-label="API 密钥" type={show ? 'text' : 'password'} value={value.secret} onChange={e => update({ secret: e.target.value })} disabled={disabled} autoComplete="off" autoCapitalize="off" spellCheck={false}/><button type="button" className="icon-button" aria-label={show ? '隐藏密钥' : '显示密钥'} onClick={() => setShow(!show)}>{show ? <EyeOff size={17}/> : <Eye size={17}/>}</button></span></label>}
    </>}
    <label className="field">模型 ID<input aria-label="默认模型 ID" value={value.model} onChange={e => update({ model: e.target.value })} disabled={disabled} placeholder={provider === 'codex' ? '模型 ID' : '例如 sonnet'} autoCapitalize="off" spellCheck={false}/></label>
    <label className="field">默认思考程度<input aria-label="默认思考程度" value={value.effort} onChange={e => update({ effort: e.target.value })} disabled={disabled} placeholder="留空使用代理默认" autoCapitalize="off" spellCheck={false}/></label>
    {choices('常用思考程度', [['', '代理默认'], ['low', '低'], ['medium', '中'], ['high', '高'], ...(provider === 'codex' ? [['xhigh', '极高'] as [string, string]] : [])], value.effort, effort => update({ effort }))}
    
    {provider === 'codex' && <p className="field-warning">保存会移除 TOML 注释</p>}
  </div>;
}
