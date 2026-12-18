import { z } from 'zod'
import type { LlmContent, LlmProvider } from './types.js'

interface GeminiOptions {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl: string
  readonly authMode: 'x-goog-api-key' | 'bearer'
}
type GeminiPart = { readonly text: string } | { readonly inlineData: { readonly mimeType: string; readonly data: string } }
interface GeminiRequest {
  readonly systemInstruction?: { readonly parts: readonly GeminiPart[] }
  readonly contents: ReadonlyArray<{ readonly role: 'user' | 'model'; readonly parts: readonly GeminiPart[] }>
}

const responseSchema = z.object({
  promptFeedback: z.object({ blockReason: z.string().optional() }).optional(),
  candidates: z.array(z.object({
    finishReason: z.string().optional(),
    content: z.object({ parts: z.array(z.object({ text: z.string().optional(), thought: z.boolean().optional() })) }).optional()
  })).optional()
})

/** 原生接口只接收内嵌图片，避免对 QQ 或任意远程图片地址发起额外下载。 */
function mapParts(content: LlmContent): GeminiPart[] {
  if (typeof content === 'string') return [{ text: content }]
  return content.map((part) => {
    if (part.type === 'text') return { text: part.text }
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,((?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?)$/.exec(part.image_url.url)
    const mimeType = match?.[1]
    const data = match?.[2]
    if (!mimeType || !data) throw new Error('Gemini 原生图片仅支持标准 Base64 data URL，不支持远程图片地址')
    return { inlineData: { mimeType, data } }
  })
}

/** Gemini generateContent 原生协议；所有异常只输出固定描述，防止上游正文或凭据进入日志。 */
export function createGeminiProvider(options: GeminiOptions): LlmProvider {
  const url = `${options.baseUrl.replace(/\/+$/, '')}/models/${encodeURIComponent(options.model)}:generateContent`
  return {
    async chat(messages) {
      const systemParts = messages.filter((message) => message.role === 'system').flatMap((message) => mapParts(message.content))
      const request: GeminiRequest = {
        ...(systemParts.length ? { systemInstruction: { parts: systemParts } } : {}),
        contents: messages.filter((message) => message.role !== 'system').map((message) => ({ role: message.role === 'assistant' ? 'model' : 'user', parts: mapParts(message.content) }))
      }
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (options.authMode === 'bearer') headers.Authorization = `Bearer ${options.apiKey}`
      else headers['x-goog-api-key'] = options.apiKey
      const signal = AbortSignal.timeout(60_000)
      let response: Response
      try {
        response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(request), signal, redirect: 'error' })
      } catch {
        throw new Error(signal.aborted ? 'Gemini 请求超时' : 'Gemini 网络请求失败')
      }
      if (!response.ok) throw new Error(`Gemini 请求失败（HTTP ${response.status}）`)
      let payload: unknown
      try { payload = await response.json() } catch {
        throw new Error(signal.aborted ? 'Gemini 请求超时' : 'Gemini 响应不是有效 JSON')
      }
      const parsed = responseSchema.safeParse(payload)
      if (!parsed.success) throw new Error('Gemini 响应结构无效')
      const candidate = parsed.data.candidates?.[0]
      if (parsed.data.promptFeedback?.blockReason || ['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'IMAGE_SAFETY'].includes(candidate?.finishReason ?? '')) {
        throw new Error('Gemini 响应被安全策略拦截')
      }
      // 只返回首个候选的公开文本，thought 部分不得作为机器人回答发送。
      const text = candidate?.content?.parts.filter((part) => !part.thought).map((part) => part.text ?? '').join('').trim()
      if (!text) throw new Error('Gemini 未返回文本内容')
      return text
    }
  }
}
