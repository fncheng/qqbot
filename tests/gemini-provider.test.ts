import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGeminiProvider } from '../src/llm/gemini-provider.js'

const fetchMock = vi.fn<typeof fetch>()
const options = { apiKey: 'secret-key', model: 'gemini/custom', baseUrl: 'https://proxy.example/prefix/v1beta///', authMode: 'x-goog-api-key' as const }
const messages = [{ role: 'user' as const, content: '问题' }]
function reply(payload: unknown): Response { return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' } }) }
function answer(text = '回答'): Response { return reply({ candidates: [{ content: { parts: [{ text }] } }] }) }

describe('Gemini 原生适配器', () => {
  beforeEach(() => { vi.stubGlobal('fetch', fetchMock); fetchMock.mockReset() })
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

  it('保持前缀、编码模型路径，映射系统提示词、历史和内嵌图片', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    fetchMock.mockResolvedValue(answer(' 回答 '))
    const provider = createGeminiProvider(options)
    await expect(provider.chat([
      { role: 'system', content: '系统规则' },
      { role: 'user', content: '历史问题' },
      { role: 'assistant', content: '历史回答' },
      { role: 'user', content: [{ type: 'text', text: '看图' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,aGVsbG8=' } }] }
    ])).resolves.toBe('回答')
    expect(timeout).toHaveBeenCalledWith(60_000)
    expect(fetchMock).toHaveBeenCalledWith('https://proxy.example/prefix/v1beta/models/gemini%2Fcustom:generateContent', {
      method: 'POST', redirect: 'error', signal: expect.any(AbortSignal),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'secret-key' },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: '系统规则' }] }, contents: [
        { role: 'user', parts: [{ text: '历史问题' }] }, { role: 'model', parts: [{ text: '历史回答' }] },
        { role: 'user', parts: [{ text: '看图' }, { inlineData: { mimeType: 'image/png', data: 'aGVsbG8=' } }] }
      ] })
    })
  })

  it('只发送 bearer 认证，纯文本对话不发送 systemInstruction 和推理参数', async () => {
    fetchMock.mockResolvedValue(answer())
    await createGeminiProvider({ ...options, authMode: 'bearer' }).chat(messages)
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toEqual({ 'Content-Type': 'application/json', Authorization: 'Bearer secret-key' })
    expect(fetchMock.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ contents: [{ role: 'user', parts: [{ text: '问题' }] }] }))
  })

  it('只提取首个候选并过滤内部思考', async () => {
    fetchMock.mockResolvedValue(reply({ candidates: [
      { content: { parts: [{ text: '秘密', thought: true }, { text: '答' }, { text: '案', thought: false }] } },
      { content: { parts: [{ text: '第二个候选' }] } }
    ] }))
    await expect(createGeminiProvider(options).chat(messages)).resolves.toBe('答案')
  })

  it.each(['https://qq.example/image.png', 'data:image/png;base64,invalid!', 'data:text/plain;base64,aGVsbG8=', 'data:image/png;base64,'])('拒绝不支持的图片且不发送请求 %s', async (url) => {
    await expect(createGeminiProvider(options).chat([{ role: 'user', content: [{ type: 'image_url', image_url: { url } }] }])).rejects.toThrow('仅支持标准 Base64 data URL')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([{}, { candidates: [] }, { candidates: [{ content: { parts: [] } }] }, { candidates: [{ content: { parts: [{ text: ' ' }] } }] }, { candidates: [{ content: { parts: [{ text: '思考', thought: true }] } }] }])('无公开文本时失败 %j', async (payload) => {
    fetchMock.mockResolvedValue(reply(payload))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow('未返回文本内容')
  })

  it.each([null, [], { candidates: 'bad' }, { candidates: [{ content: { parts: [{ text: 123 }] } }] }])('拒绝畸形响应 %j', async (payload) => {
    fetchMock.mockResolvedValue(reply(payload))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow('响应结构无效')
  })

  it.each([{ promptFeedback: { blockReason: 'SAFETY' } }, { candidates: [{ finishReason: 'SAFETY', content: { parts: [{ text: '不应返回' }] } }] }])('识别安全拦截 %j', async (payload) => {
    fetchMock.mockResolvedValue(reply(payload))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow('安全策略拦截')
  })

  it('HTTP 失败不暴露上游正文或凭据', async () => {
    fetchMock.mockResolvedValue(new Response('secret-key 系统规则 原始正文', { status: 401 }))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow(/^Gemini 请求失败（HTTP 401）$/)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('非 JSON 响应不泄露原文', async () => {
    fetchMock.mockResolvedValue(new Response('secret-key 系统规则'))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow(/^Gemini 响应不是有效 JSON$/)
  })

  it('网络异常不泄露底层错误', async () => {
    fetchMock.mockRejectedValue(new Error('secret-key 系统规则'))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow(/^Gemini 网络请求失败$/)
  })

  it('超时返回固定错误', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    fetchMock.mockRejectedValue(new Error('secret-key'))
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow(/^Gemini 请求超时$/)
  })

  it('读取响应正文超时也返回固定错误', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort())
    const response = answer()
    vi.spyOn(response, 'json').mockRejectedValue(new Error('secret-key'))
    fetchMock.mockResolvedValue(response)
    await expect(createGeminiProvider(options).chat(messages)).rejects.toThrow(/^Gemini 请求超时$/)
  })
})
