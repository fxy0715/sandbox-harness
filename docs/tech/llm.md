# 技术设计：llm

> - 状态：设计草案（M1 fake adapter，M2 真实适配器）
> - 代码位置：`src/llm/`
> - 上级文档：[架构设计](../architecture.md) · [需求文档](../requirements.md)

## 1. 职责范围

统一模型流式事件协议，隔离供应商差异、超时与错误分类。M1 先提供 fake adapter 供确定性测试使用，M2 实现 OpenAI-compatible 适配器。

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
