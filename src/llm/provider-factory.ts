import type { AppConfig } from '../config/env.js'
import { createGeminiProvider } from './gemini-provider.js'
import { createOpenAiCompatibleProvider } from './openai-compatible-provider.js'
import type { LlmProvider } from './types.js'

/** 只创建显式选中的协议适配器；请求失败时不切换服务商。 */
export function createLlmProvider(config: AppConfig): LlmProvider {
  if (config.LLM_PROVIDER === 'gemini') {
    return createGeminiProvider({ apiKey: config.GEMINI_API_KEY, model: config.GEMINI_MODEL, baseUrl: config.GEMINI_BASE_URL, authMode: config.GEMINI_AUTH_MODE })
  }
  return createOpenAiCompatibleProvider(config.OPENAI_API_KEY, config.OPENAI_MODEL, config.OPENAI_BASE_URL, config.LLM_REASONING_EFFORT)
}
