import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config/env.js'

const common = { DATABASE_URL: 'postgresql://u:p@localhost/db', NAPCAT_WS_URL: 'ws://localhost:3001', OPENAI_SYSTEM_PROMPT: 'system' }
const openai = { OPENAI_API_KEY: 'key', OPENAI_MODEL: 'model' }
const gemini = { LLM_PROVIDER: 'gemini', GEMINI_API_KEY: 'key', GEMINI_MODEL: 'gemini-model' }

describe('LLM 协议配置', () => {
  it.each([undefined, '', '   ', 'openai'])('默认使用 OpenAI %s', (provider) => {
    expect(loadConfig({ ...common, ...openai, LLM_PROVIDER: provider }).LLM_PROVIDER).toBe('openai')
  })
  it('仅提供 Gemini 配置即可启动，默认官方地址与 API Key 认证', () => {
    const config = loadConfig({ ...common, ...gemini })
    expect(config).toMatchObject({ LLM_PROVIDER: 'gemini', GEMINI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta', GEMINI_AUTH_MODE: 'x-goog-api-key' })
  })
  it('两组同时存在时只校验选中组', () => {
    expect(loadConfig({ ...common, ...openai, GEMINI_BASE_URL: 'invalid', GEMINI_AUTH_MODE: 'invalid' }).LLM_PROVIDER).toBe('openai')
    expect(loadConfig({ ...common, ...openai, ...gemini, OPENAI_BASE_URL: 'invalid', LLM_REASONING_EFFORT: 'invalid' }).LLM_PROVIDER).toBe('gemini')
  })
  it('保留第三方路径前缀，移除尾部斜杠并接受 bearer', () => {
    expect(loadConfig({ ...common, ...gemini, GEMINI_BASE_URL: 'http://localhost:8000/prefix/v1///', GEMINI_AUTH_MODE: 'bearer' })).toMatchObject({ GEMINI_BASE_URL: 'http://localhost:8000/prefix/v1', GEMINI_AUTH_MODE: 'bearer' })
  })
  it.each([
    { ...openai, OPENAI_API_KEY: '' }, { ...openai, OPENAI_MODEL: '  ' },
    { ...gemini, GEMINI_API_KEY: undefined }, { ...gemini, GEMINI_MODEL: '' },
    { ...gemini, GEMINI_AUTH_MODE: 'invalid' }, { ...openai, LLM_PROVIDER: 'auto' }
  ])('拒绝缺失选中组或非法协议 %j', (input) => {
    expect(() => loadConfig({ ...common, ...input })).toThrow()
  })
  it.each(['ftp://example.com/v1', 'https://user:password@example.com/v1', 'https://example.com/v1?key=secret', 'https://example.com/v1#fragment', 'https://example.com/v1/models', 'https://example.com/v1/models/gemini:generateContent', 'https://example.com/v1:generateContent', 'invalid'])('拒绝非法 Gemini 地址 %s', (baseUrl) => {
    expect(() => loadConfig({ ...common, ...gemini, GEMINI_BASE_URL: baseUrl })).toThrow()
  })
})
