---
type: design
feature: chat-interaction
status: active
created: 2026-12-17
updated: 2026-12-17
related: []
---

# Gemini 原生 API 接入方案

## 结论与依据

在现有 `LlmProvider.chat` 边界增加 Gemini 原生适配器，并通过 `LLM_PROVIDER` 显式选择适配器。默认 `openai`，保留原有部署行为；`gemini` 调用 `POST {GEMINI_BASE_URL}/models/{GEMINI_MODEL}:generateContent`。两组配置可以同时存在，但绝不自动切换或失败回退。

已核实 `src/index.ts` 当前固定创建 OpenAI 适配器；`src/config/env.ts` 无模型白名单但强制要求 OpenAI 凭据；聊天及群聊总结共用一个 provider。配置模板及 Feature 入口已有用户未提交修改，必须保留。

接口依据为 [Gemini generateContent 官方文档](https://ai.google.dev/api/generate-content)，第三方必须实现相同的请求和响应契约。具体模型可用性、网络可达性及第三方鉴权需部署后真实验收。

## 目标与范围

- 支持 Gemini 原生文本对话、多轮历史、系统提示词和群聊总结。
- 维持 OpenAI 原有请求及推理配置，模型名称由配置提供。
- 不增加 SDK 依赖、模型白名单、运行时聊天切换、自动回退、流式输出或数据库变更。
- 本次原生图片支持限于标准 Base64 data URL；QQ 引用的 HTTP 图片需明确报不支持，不能静默丢弃。下载任意远程图片涉及独立的网络访问与资源限制问题，后续另行设计。OpenAI 兼容模式的图片行为不变。

## 候选方案与取舍

| 方案 | 优点 | 缺点及适用条件 |
| --- | --- | --- |
| 新增原生适配器，使用 Node fetch（采用） | 复用现有 provider 边界，无新增依赖，原生第三方可直接接入 | 需要维护请求映射、响应校验及错误处理；适合本次单一 generateContent 接入 |
| 强制第三方提供 OpenAI 兼容接口 | 无代码改动 | 第三方只有原生接口时不满足目标 |
| 引入 Google SDK | 覆盖更多官方能力 | 增加依赖及第三方 base URL 适配成本；当前只需单一 REST 方法，收益有限 |

原生适配器的主要代价是维护两种协议；若将来需要上传文件、工具调用或完整多模态，再评估 SDK。

## 配置契约

```dotenv
LLM_PROVIDER=openai
OPENAI_API_KEY=
OPENAI_BASE_URL=
OPENAI_MODEL=gpt-4.1-mini
GEMINI_API_KEY=
# 填写版本基础路径，允许第三方路径前缀，不含 /models 或 :generateContent。
GEMINI_BASE_URL=https://generativelanguage.googleapis.com/v1beta
GEMINI_MODEL=
# x-goog-api-key 或 bearer；只发送选定的一种认证头。
GEMINI_AUTH_MODE=x-goog-api-key
```

- 未设置或空白的 `LLM_PROVIDER` 使用 `openai`；未知值启动失败。
- 仅选中配置组必须提供非空 Key 和模型 ID。未选中组不要求填写，不因未选中组地址格式或缺失信息阻断启动。
- Gemini 基础地址限定 HTTP(S)，拒绝内嵌用户名密码、查询字符串、片段及完整方法地址，去掉末尾斜杠后拼接路径。保留第三方的路径前缀；模型 ID 作为单个路径段编码。
- 共用现有 `OPENAI_SYSTEM_PROMPT`（名字保留以兼容部署）和 `LLM_HISTORY_LIMIT`。`LLM_REASONING_EFFORT` 仅作用于 OpenAI 模式，Gemini 不发送该字段，也不擅自映射 thinking 参数。
- 所有变更同步到 `.env.example`、`.env.server.example` 和部署说明；模板值不代表实际密钥。

## 实施步骤

1. 修改配置校验，增加 provider 选择和 Gemini 配置，选中组启动时校验并提供明确错误。采用可保证工厂类型安全的配置联合或等效类型结构，禁止 `any` 与不必要的非空断言。
2. 新建 `src/llm/gemini-provider.ts`，以带类型的请求和 Zod 运行时响应校验调用 fetch：
   - `system` 转为 `systemInstruction.parts`，`assistant` 转为 `model`，用户转为 `user`；保持历史顺序。
   - 文本映射为 `parts[].text`；标准图片 data URL 映射为 `inlineData`；远程图片明确拒绝，不发起下载。
   - POST JSON，根据 `GEMINI_AUTH_MODE` 选择 `x-goog-api-key` 或 `Authorization: Bearer`，使用 60 秒超时，禁止重定向以免凭据被转发。
   - 从第一个 candidate 提取文本，跳过 `thought: true` 的内部思考部分；不拼接多个候选答案。
   - 非 2xx、非 JSON、结构错误、安全拦截、无文本和超时均给出明确且不包含 Key、请求正文、系统提示词或原始响应正文的错误。
3. 新建 provider 工厂并接入 `src/index.ts`；聊天与群聊总结均继续使用选中的同一个 provider。不要修改业务路由、数据库或健康检查语义。
4. 更新配置模板、聊天 Feature 入口和部署文档，说明原生与兼容接口差异、认证选项、图片限制、推理配置作用范围及应用配置的方法。

## 验证与验收

- 用模拟 fetch 验证 URL（含前缀与末尾斜杠）、方法、两种认证、系统提示词与历史映射、data URL 与远程图片拒绝、正常文本提取、thought 过滤、空响应、错误响应、畸形响应和超时设置。
- 配置测试覆盖默认 OpenAI、仅 Gemini 配置、两组同时存在、缺失选中组、非法 provider 和非法 URL。
- 工厂测试确认只创建选中 provider，且没有自动回退；回归已有 OpenAI、路由和总结测试。
- 执行 `pnpm lint` 和 `pnpm test`。不主动执行构建、编译或生成代码命令；检查结果必须区分模拟接口与真实第三方请求。此次不读取实际 `.env` 密钥、不连接真实模型或服务器、不执行 Git 提交。
- 实施完成后检查差异，确保原有系统提示词修改仍然保留。

## 部署和回退

实施代码需先进入服务器实际使用的新版本镜像或源码；仅更改旧镜像的环境变量不会获得新适配器。更新版本并配置 `.env` 后执行 `sudo docker compose -f docker-compose.server.yml up -d --force-recreate qq-bot`，再通过真实 QQ 对话和群聊总结验收。

回退时将 `LLM_PROVIDER=openai`，填写可用的 OpenAI 兼容配置后重新创建业务容器。无数据库迁移。

## 本次实施结果

- 已新增 Gemini 原生适配器、配置选择工厂及选中配置组的启动校验，并接入聊天和群聊总结共用实例。
- 已更新两份环境模板、README、部署指南和聊天 Feature 入口，保留原有未提交的系统提示词内容。
- `pnpm lint` 通过；`pnpm test` 的 12 个文件、76 项测试全部通过，其中本次新增 46 项；`git diff --check` 通过。父 agent 已审阅协议映射、配置及测试。
- 未执行构建、编译或独立类型检查，未读取真实凭据、调用第三方 API、修改服务器或执行 Git 提交。真实模型及 QQ 流程仍待部署验收。
