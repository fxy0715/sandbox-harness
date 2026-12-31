# 技术设计：llm

> - 状态：实现中（M1 fake adapter、M2 OpenAI-compatible SSE 适配器已实现）
> - 代码位置：`src/llm/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

统一模型流式事件协议，隔离供应商差异、超时与错误分类。M1 先提供 fake adapter 供确定性测试使用，M2 实现 OpenAI-compatible 适配器。

## 当前实现（M1）

- `src/llm/types.ts`：`LlmAdapter`、`LlmChatRequest`、`LlmMessage`、`LlmStreamEvent`、`LlmTurnResult` 与 `LlmToolSchema`。
- `src/llm/fake.ts`：`FakeLlmAdapter` 接受固定轮次脚本或 `(request, index)` 工厂，发出 `reasoning_delta` / `text_delta` / `tool_call_delta` / `usage` 事件；请求前检查 `AbortSignal`；记录每次请求供测试断言。
- `createDefaultFakeAdapter()` 为 CLI 提供确定性脚本：`glob **/*` → `read_file README.md` → 最终回答。

### 当前实现（M2）

- `src/llm/openai-compatible.ts`：`OpenAiCompatibleAdapter` 调用 `${SANDBOX_HARNESS_BASE_URL}/chat/completions`，流式解析 `data:` 行与 `[DONE]`，按 `index` 拼接 `tool_calls` 增量（id / name / arguments）、`reasoning_content` / `content` 与 `usage`；将工具 schema 转为 OpenAI `tools` 格式。
- 配置全部来自环境变量：通用 provider 使用 `SANDBOX_HARNESS_API_KEY`、`SANDBOX_HARNESS_BASE_URL`（默认 `https://api.openai.com/v1`）、`SANDBOX_HARNESS_MODEL`、`SANDBOX_HARNESS_MODEL_TIMEOUT_MS`（默认 120000）。
- 内置 `cmaiot`（`onerouter-cmaiot`）provider preset：`SANDBOX_HARNESS_PROVIDER=cmaiot`（或未指定 provider 但设置了 `ONEROUTER_CMAIOT_API_KEY` 时自动启用），Base URL `https://onerouter.cmaiot.cn/v1`，API Key 读取 `ONEROUTER_CMAIOT_API_KEY`（也兼容 `SANDBOX_HARNESS_API_KEY`），未设置 `SANDBOX_HARNESS_MODEL` 时默认模型为 `Auto`；可显式设置 `SANDBOX_HARNESS_MODEL` 为 `Auto`、`Kimi-K2.6-CODING`、`GLM-5.3-Flash`、`qwen3.7-max` 等模型 ID。
- 内置 `workbuddy` provider：`SANDBOX_HARNESS_PROVIDER=workbuddy`（兼容 `wb`）。运行时只读加载 `~/.workbuddy/models.json`（可用 `SANDBOX_HARNESS_WORKBUDDY_MODELS_FILE` 覆盖路径），按模型 ID 读取对应的 URL 与模型列表；`url` 中的 `/chat/completions` 会被归一化为 Base URL。未设置 `SANDBOX_HARNESS_MODEL` 时优先选 `Auto`，否则选第一个模型。
- `listAvailableModels(env)` 为桌面端模型下拉框提供候选列表：`cmaiot` provider 返回内置 `CMAIOT_MODELS` 列表；`workbuddy` provider 返回 `models.json` 中的模型 ID；总是包含 `fake`（本地模拟），并去重。
- WorkBuddy 是本地客户端而不是本地推理服务：它的 `models.json` 中的 `apiKey` 是 `$wbEncrypted` 加密对象，无法由本应用直接解密复用。`workbuddy` provider 只复用模型列表/地址，密钥必须来自 `SANDBOX_HARNESS_API_KEY` 或 `ONEROUTER_CMAIOT_API_KEY`（或使用旧的明文 `apiKey` 条目）；密钥只在内存中使用，不复制到仓库或日志。
- 错误处理：HTTP 非 2xx → `MODEL_HTTP_ERROR`（429/5xx 可重试，不读取响应体）；HTTP 200 SSE 中的 `error` 对象 → `MODEL_STREAM_ERROR`（只保留错误类型/码，不输出原始响应体）；超时 → `MODEL_TIMEOUT`；无文本且无工具调用 → `MODEL_EMPTY_OUTPUT`。API Key 仅用于 Authorization 请求头，不写入日志或事件。

## 2. 适配器接口

```ts
interface LlmAdapter {
  streamChat(req: {
    model: string
    messages: LlmMessage[]
    tools?: ToolSchema[]
    signal?: AbortSignal
  }, onEvent: (e: LlmStreamEvent) => void): Promise<LlmTurnResult>
}

type LlmStreamEvent =
  | { type: 'text_delta'; text: string }
  | { type: 'reasoning_delta'; text: string }
  | { type: 'tool_call_delta'; index: number; id?: string; name?: string; argsFragment?: string }
  | { type: 'usage'; inputTokens?: number; outputTokens?: number; totalTokens?: number }

type LlmTurnResult = {
  content: string
  reasoning?: string
  toolCalls: ToolCall[]
  finishReason: 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error'
  usage: TokenUsage
}
```

## 3. 约定

- 首版只实现 OpenAI-compatible 的 `chat/completions` 流式协议，支持 `data:` 行、`[DONE]` 结束、`tool_calls` 增量拼接和 usage。
- 部分网关会在 HTTP 200 的 SSE 中返回 `error` 对象，适配器必须识别并抛出受控错误，日志中不输出原始响应体或凭据。
- 流结束后若既无文本也无工具调用，归类为「模型无有效输出」，写入失败事件并保存已有部分内容。
- API Key 只从环境变量或凭据存储读取，不进入代码、日志、会话事件与前端可见字段。
- temperature、top_p、思考开关等按模型配置传递，不硬编码为单一供应商默认值。
