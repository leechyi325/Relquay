import { z } from 'zod';

/** 自定义接口：地址可写完整 URL，或以 / 开头的相对路径；地址、请求头、请求体里可用 {key} {base} {model}。 */
export const providerEndpointSchema = z.object({
  url: z.string().trim().max(2000).default(''),
  method: z.enum(['GET', 'POST']).optional(),
  headers: z.record(z.string().max(200), z.string().max(2000)).optional(),
  body: z.string().max(20000).optional(),
  /** 结果在 JSON 里的路径，如 data.balance；模型列表则指向数组 */
  extract: z.string().trim().max(200).optional(),
  /** 模型列表里 ID 所在的字段，默认 id */
  field: z.string().trim().max(100).optional(),
  /** 余额前后缀，如 ¥ 或 USD */
  unit: z.string().max(20).optional(),
  suffix: z.string().max(20).optional()
});
export type ProviderEndpoint = z.infer<typeof providerEndpointSchema>;
const modelName = z.string().trim().max(200).default('');
export const providerFormSchema = z.object({
  name: z.string().trim().min(1, '请填写名称').max(60),
  baseUrl: z.string().trim().url('接口地址需要以 http:// 或 https:// 开头').max(500).refine(value => /^https?:/i.test(value), '接口地址需要以 http:// 或 https:// 开头'),
  authHeader: z.enum(['bearer', 'x-api-key']).default('bearer'),
  models: z.array(z.string().trim().min(1).max(200)).max(500).default([]),
  /** 模型的上下文窗口（Token）；代理不认识第三方模型，需要由这里告诉它 */
  windows: z.record(z.string().max(200), z.number().int().min(1000).max(100_000_000)).default({}),
  mainModel: modelName, opusModel: modelName, sonnetModel: modelName, haikuModel: modelName,
  modelsApi: providerEndpointSchema.optional(), testApi: providerEndpointSchema.optional(), balanceApi: providerEndpointSchema.optional()
});
export const agentSchema = z.enum(['claude', 'codex']);
export type ProviderAgent = z.infer<typeof agentSchema>;
export type ProviderForm = z.infer<typeof providerFormSchema>;
export type ProviderView = ProviderForm & { id: string; active: boolean; hasKey: boolean; keyHint: string };
export type ProviderTestResult = { ok: boolean; ms: number; message: string };
