import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from '../src/config/env.js'
import { createLlmProvider } from '../src/llm/provider-factory.js'
import { createGeminiProvider } from '../src/llm/gemini-provider.js'
import { createOpenAiCompatibleProvider } from '../src/llm/openai-compatible-provider.js'

const mocks = vi.hoisted(() => ({ openai: { chat: vi.fn() }, gemini: { chat: vi.fn() } }))
vi.mock('../src/llm/openai-compatible-provider.js', () => ({ createOpenAiCompatibleProvider: vi.fn(() => mocks.openai) }))
vi.mock('../src/llm/gemini-provider.js', () => ({ createGeminiProvider: vi.fn(() => mocks.gemini) }))
const common = { DATABASE_URL: 'postgresql://u:p@localhost/db', NAPCAT_WS_URL: 'ws://localhost:3001', OPENAI_SYSTEM_PROMPT: 'system', OPENAI_API_KEY: 'openai-key', OPENAI_MODEL: 'openai-model', GEMINI_API_KEY: 'gemini-key', GEMINI_MODEL: 'gemini-model' }

describe('LLM 工厂', () => {
  beforeEach(() => { vi.clearAllMocks() })
  it('默认只创建 OpenAI 并保留推理配置', () => {
    const provider = createLlmProvider(loadConfig({ ...common, LLM_REASONING_EFFORT: 'high' }))
    expect(provider).toBe(mocks.openai)
    expect(createOpenAiCompatibleProvider).toHaveBeenCalledWith('openai-key', 'openai-model', undefined, 'high')
    expect(createGeminiProvider).not.toHaveBeenCalled()
  })
  it('只创建 Gemini，失败不自动回退', async () => {
    const provider = createLlmProvider(loadConfig({ ...common, LLM_PROVIDER: 'gemini' }))
    expect(provider).toBe(mocks.gemini)
    expect(createGeminiProvider).toHaveBeenCalledWith({ apiKey: 'gemini-key', model: 'gemini-model', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', authMode: 'x-goog-api-key' })
    mocks.gemini.chat.mockRejectedValue(new Error('失败'))
    await expect(provider.chat([{ role: 'user', content: '问题' }])).rejects.toThrow('失败')
    expect(createOpenAiCompatibleProvider).not.toHaveBeenCalled()
  })
})
