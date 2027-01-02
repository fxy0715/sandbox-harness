import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { HarnessError, isAbortError } from '../core/errors.js'
import type { FinishReason, TokenUsage, ToolCall } from '../core/types.js'
import type { LlmAdapter, LlmChatRequest, LlmMessage, LlmStreamEvent, LlmTurnResult } from './types.js'

export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1'
export const DEFAULT_MODEL_TIMEOUT_MS = 120_000
export const CMAIOT_BASE_URL = 'https://onerouter.cmaiot.cn/v1'
export const CMAIOT_API_KEY_ENV = 'ONEROUTER_CMAIOT_API_KEY'
export const CMAIOT_DEFAULT_MODEL = 'Auto'
/** Models offered by the cmaiot router when that preset is the active provider. */
export const CMAIOT_MODELS = [
  'Auto',
  'Auto-inner',
  'Auto-flash',
  'Auto-Multi',
  'Kimi-K2.5-CODING',
  'Kimi-K2.6-CODING',
  'qwen3.7-max',
  'GLM-5.3-Flash',
  'Qwen3-VL-8B-Instruct',
  'Qwen3.8-27B-FP8',
  'GLM-Model',
] as const

/** Entry from the WorkBuddy models.json list; `apiKey` is usually an encrypted object and thus unusable. */
export interface WorkBuddyModel {
  id: string
  url: string
  apiKey?: string
  useCustomProtocol?: boolean
}

/** Reads WorkBuddy's model list from `SANDBOX_HARNESS_WORKBUDDY_MODELS_FILE` or `~/.workbuddy/models.json`. */
export function loadWorkBuddyModels(env: NodeJS.ProcessEnv = process.env): WorkBuddyModel[] {
  const file = env['SANDBOX_HARNESS_WORKBUDDY_MODELS_FILE']?.trim() || join(homedir(), '.workbuddy', 'models.json')

  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    throw new HarnessError('MODEL_CONFIG_ERROR', `WorkBuddy models file is not readable: ${file}`)
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new HarnessError('MODEL_CONFIG_ERROR', 'WorkBuddy models file is not valid JSON')
  }
  if (!Array.isArray(parsed)) {
    throw new HarnessError('MODEL_CONFIG_ERROR', 'WorkBuddy models file must contain an array')
  }

  return parsed.flatMap((item): WorkBuddyModel[] => {
    if (!item || typeof item !== 'object') return []
    const record = item as Record<string, unknown>
    if (typeof record['id'] !== 'string' || typeof record['url'] !== 'string') return []
    return [
      {
        id: record['id'],
        url: record['url'],
        ...(typeof record['apiKey'] === 'string' ? { apiKey: record['apiKey'] } : {}),
        ...(typeof record['useCustomProtocol'] === 'boolean' ? { useCustomProtocol: record['useCustomProtocol'] } : {}),
      },
    ]
  })
}

/** Resolved connection settings for one provider. */
export interface OpenAiCompatibleConfig {
  apiKey: string
  baseUrl: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}

/**
 * Resolves provider settings from the environment:
 * `SANDBOX_HARNESS_PROVIDER=workbuddy|wb` reads the WorkBuddy model list;
 * `cmaiot` (or the default when a cmaiot key/base URL is present) uses the
 * cmaiot router; anything else is a generic OpenAI-compatible endpoint.
 * Throws MODEL_CONFIG_ERROR when no API key can be resolved.
 */
export function loadOpenAiCompatibleConfig(
  env: NodeJS.ProcessEnv = process.env,
  model?: string,
): OpenAiCompatibleConfig {
  const provider = env['SANDBOX_HARNESS_PROVIDER']?.trim().toLowerCase()
  const cmaiotKey = env[CMAIOT_API_KEY_ENV]?.trim()
  const genericKey = env['SANDBOX_HARNESS_API_KEY']?.trim()
  const configuredBaseUrl = env['SANDBOX_HARNESS_BASE_URL']?.trim()
  const timeoutRaw = env['SANDBOX_HARNESS_MODEL_TIMEOUT_MS']?.trim()
  const timeout = timeoutRaw ? Number(timeoutRaw) : undefined
  const timeoutOption = timeout !== undefined && Number.isFinite(timeout) && timeout > 0 ? { timeoutMs: timeout } : {}

  if (provider === 'workbuddy' || provider === 'wb') {
    const models = loadWorkBuddyModels(env)
    const requested = model?.trim() || env['SANDBOX_HARNESS_MODEL']?.trim()
    const entry = requested
      ? models.find((item) => item.id === requested)
      : (models.find((item) => item.id === 'Auto') ?? models[0])

    if (!entry) {
      throw new HarnessError('MODEL_CONFIG_ERROR', `WorkBuddy model is not configured: ${requested ?? '(default)'}`)
    }
    if (entry.useCustomProtocol) {
      throw new HarnessError('MODEL_CONFIG_ERROR', `WorkBuddy model ${entry.id} uses an unsupported custom protocol`)
    }
    const apiKey = entry.apiKey || genericKey || cmaiotKey
    if (!apiKey) {
      throw new HarnessError(
        'MODEL_CONFIG_ERROR',
        `WorkBuddy model ${entry.id} has no readable API key (WorkBuddy stores apiKey encrypted); set SANDBOX_HARNESS_API_KEY or ONEROUTER_CMAIOT_API_KEY`,
      )
    }

    return {
      apiKey,
      baseUrl: entry.url
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/chat\/completions$/i, '')
        .replace(/\/+$/, ''),
      ...timeoutOption,
    }
  }

  const cmaiotMode =
    provider === 'cmaiot' ||
    provider === 'onerouter-cmaiot' ||
    (provider === undefined && (Boolean(cmaiotKey) || (configuredBaseUrl?.includes('cmaiot.cn') ?? false)))

  const apiKey = cmaiotMode ? cmaiotKey || genericKey : genericKey || cmaiotKey
  if (!apiKey) {
    throw new HarnessError(
      'MODEL_CONFIG_ERROR',
      'SANDBOX_HARNESS_API_KEY or ONEROUTER_CMAIOT_API_KEY is required (or use --model fake)',
    )
  }

  const baseUrl = (configuredBaseUrl || (cmaiotMode ? CMAIOT_BASE_URL : DEFAULT_OPENAI_BASE_URL)).replace(/\/+$/, '')
  return {
    apiKey,
    baseUrl,
    ...timeoutOption,
  }
}

/**
 * Model used when the caller does not pick one explicitly:
 * `SANDBOX_HARNESS_MODEL` first, then WorkBuddy's Auto / first entry, then
 * cmaiot's Auto when it is the configured provider, else `fake` (no network).
 */
export function resolveDefaultModel(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env['SANDBOX_HARNESS_MODEL']?.trim()
  if (explicit) return explicit

  const provider = env['SANDBOX_HARNESS_PROVIDER']?.trim().toLowerCase()
  if (provider === 'workbuddy' || provider === 'wb') {
    try {
      const models = loadWorkBuddyModels(env)
      return models.find((item) => item.id === 'Auto')?.id ?? models[0]?.id ?? 'Auto'
    } catch {
      return 'Auto'
    }
  }

  const configuredBaseUrl = env['SANDBOX_HARNESS_BASE_URL']?.trim()
  const cmaiotConfigured =
    provider === 'cmaiot' ||
    provider === 'onerouter-cmaiot' ||
    (provider === undefined &&
      (Boolean(env[CMAIOT_API_KEY_ENV]?.trim()) || (configuredBaseUrl?.includes('cmaiot.cn') ?? false)))

  return cmaiotConfigured ? CMAIOT_DEFAULT_MODEL : 'fake'
}

/**
 * Model ids offered in pickers: the explicit `SANDBOX_HARNESS_MODEL` first
 * (when set), then provider-specific entries, and always `fake`.
 */
export function listAvailableModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const provider = env['SANDBOX_HARNESS_PROVIDER']?.trim().toLowerCase()
  const explicit = env['SANDBOX_HARNESS_MODEL']?.trim()
  const configuredBaseUrl = env['SANDBOX_HARNESS_BASE_URL']?.trim()
  const cmaiotConfigured =
    provider === 'cmaiot' ||
    provider === 'onerouter-cmaiot' ||
    (provider === undefined &&
      (Boolean(env[CMAIOT_API_KEY_ENV]?.trim()) || (configuredBaseUrl?.includes('cmaiot.cn') ?? false)))

  const models: string[] = []
  if (provider === 'workbuddy' || provider === 'wb') {
    try {
      models.push(...loadWorkBuddyModels(env).map((model) => model.id))
    } catch {
      // The model picker still offers fake when the WorkBuddy config is unavailable.
    }
  } else if (cmaiotConfigured) {
    models.push(...CMAIOT_MODELS)
  }
  if (explicit) models.unshift(explicit)

  return [...new Set([...models, 'fake'].filter((model) => model.length > 0))]
}

/** Convenience factory: resolves config from `env` and wraps it in an adapter. */
export function createOpenAiCompatibleAdapterFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  model?: string,
): OpenAiCompatibleAdapter {
  return new OpenAiCompatibleAdapter(loadOpenAiCompatibleConfig(env, model))
}

/**
 * OpenAI Chat Completions streaming adapter (SSE). Accumulates `content`,
 * `reasoning` and tool-call fragments (`id`/`name`/`arguments`) into one
 * `LlmTurnResult`, emits `LlmStreamEvent`s as chunks arrive, and maps stream
 * error frames to `HarnessError`. Response bodies are never logged.
 */
export class OpenAiCompatibleAdapter implements LlmAdapter {
  constructor(private readonly config: OpenAiCompatibleConfig) {}

  /**
   * Runs one streamed completion. Provider errors, timeouts, invalid SSE
   * frames, unparsable tool arguments and empty completions all surface as
   * `HarnessError`; an aborted `request.signal` rejects with the abort error.
   */
  async streamChat(request: LlmChatRequest, onEvent: (event: LlmStreamEvent) => void): Promise<LlmTurnResult> {
    const fetchImpl = this.config.fetchImpl ?? globalThis.fetch
    const timeoutMs = this.config.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS
    const timeoutSignal = AbortSignal.timeout(timeoutMs)
    const signal = request.signal ? AbortSignal.any([request.signal, timeoutSignal]) : timeoutSignal
    const body = {
      model: request.model,
      messages: request.messages.map(toOpenAiMessage),
      stream: true,
      stream_options: { include_usage: true },
      ...(request.tools && request.tools.length > 0
        ? {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema,
              },
            })),
          }
        : {}),
    }

    let response: Response
    try {
      response = await fetchImpl(`${this.config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify(body),
        signal,
      })
    } catch (error) {
      if (request.signal?.aborted || isAbortError(error)) throw error
      if (timeoutSignal.aborted) {
        throw new HarnessError('MODEL_TIMEOUT', `Model request timed out after ${timeoutMs}ms`, {
          retryable: true,
        })
      }
      throw new HarnessError('MODEL_NETWORK_ERROR', 'Model request failed before a response was received', {
        retryable: true,
      })
    }

    if (!response.ok) {
      try {
        await response.body?.cancel()
      } catch {
        // The error response body is intentionally ignored and never logged.
      }
      throw new HarnessError('MODEL_HTTP_ERROR', `Model request failed with HTTP ${response.status}`, {
        retryable: response.status === 429 || response.status >= 500,
      })
    }
    if (!response.body) {
      throw new HarnessError('MODEL_STREAM_ERROR', 'Model response has no body')
    }

    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let content = ''
    let reasoning = ''
    const toolCalls = new Map<number, { id?: string; name?: string; args: string }>()
    let finishReason: FinishReason | undefined
    let usage: TokenUsage | undefined

    // Providers split tool calls across chunks and key fragments by `index`
    // (some emit a single call without an index, hence the default 0).
    const processLine = (rawLine: string): boolean => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
      if (!line.startsWith('data:')) return false

      const payload = line.slice(5).trim()
      if (!payload) return false
      if (payload === '[DONE]') return true

      let parsed: unknown
      try {
        parsed = JSON.parse(payload)
      } catch {
        throw new HarnessError('MODEL_STREAM_ERROR', 'Received an invalid SSE data frame')
      }
      if (!parsed || typeof parsed !== 'object') return false

      const data = parsed as Record<string, unknown>
      if (data['error'] !== undefined) {
        const error = data['error'] as Record<string, unknown> | undefined
        const code =
          typeof error?.['code'] === 'string'
            ? error['code']
            : typeof error?.['type'] === 'string'
              ? error['type']
              : 'provider_error'
        throw new HarnessError('MODEL_STREAM_ERROR', `Model provider returned an error (${code})`, {
          retryable: code === 'rate_limit_exceeded' || code === 'server_error',
        })
      }

      const choices = Array.isArray(data['choices']) ? (data['choices'] as Array<Record<string, unknown>>) : []
      const choice = choices[0]
      const delta = (choice?.['delta'] ?? {}) as Record<string, unknown>

      const text = delta['content']
      if (typeof text === 'string' && text.length > 0) {
        content += text
        onEvent({ type: 'text_delta', text })
      }

      const reasoningDelta = delta['reasoning_content'] ?? delta['reasoning']
      if (typeof reasoningDelta === 'string' && reasoningDelta.length > 0) {
        reasoning += reasoningDelta
        onEvent({ type: 'reasoning_delta', text: reasoningDelta })
      }

      if (Array.isArray(delta['tool_calls'])) {
        for (const rawCall of delta['tool_calls']) {
          if (!rawCall || typeof rawCall !== 'object') continue
          const call = rawCall as Record<string, unknown>
          const index = typeof call['index'] === 'number' ? call['index'] : 0
          const entry = toolCalls.get(index) ?? { args: '' }

          if (typeof call['id'] === 'string') entry.id = call['id']
          const fn = call['function'] as Record<string, unknown> | undefined
          const name = typeof fn?.['name'] === 'string' ? fn['name'] : undefined
          const argsFragment = typeof fn?.['arguments'] === 'string' ? fn['arguments'] : undefined
          if (name !== undefined) entry.name = name
          if (argsFragment !== undefined) entry.args += argsFragment
          toolCalls.set(index, entry)

          onEvent({
            type: 'tool_call_delta',
            index,
            ...(entry.id !== undefined ? { id: entry.id } : {}),
            ...(name !== undefined ? { name } : {}),
            ...(argsFragment !== undefined ? { argsFragment } : {}),
          })
        }
      }

      // `finish_reason` and usage often arrive on different chunks; keep the last seen.
      const rawFinish = choice?.['finish_reason']
      if (typeof rawFinish === 'string') {
        finishReason = mapFinishReason(rawFinish, toolCalls.size > 0)
      }

      const rawUsage = data['usage']
      if (rawUsage && typeof rawUsage === 'object') {
        const usageRecord = rawUsage as Record<string, unknown>
        const inputTokens = numberOr(usageRecord['prompt_tokens'], usageRecord['input_tokens'])
        const outputTokens = numberOr(usageRecord['completion_tokens'], usageRecord['output_tokens'])
        const totalTokens =
          numberOr(usageRecord['total_tokens'], usageRecord['totalTokens']) || inputTokens + outputTokens
        usage = { inputTokens, outputTokens, totalTokens }
        onEvent({ type: 'usage', ...usage })
      }

      return false
    }

    let doneSignal = false
    try {
      // SSE frames can be split across network chunks: buffer until '\n' and
      // flush any unterminated trailing frame at EOF (some proxies omit it).
      while (!doneSignal) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        let newlineIndex: number
        while ((newlineIndex = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newlineIndex)
          buffer = buffer.slice(newlineIndex + 1)
          if (processLine(line)) {
            doneSignal = true
            break
          }
        }
      }
      if (!doneSignal) {
        buffer += decoder.decode()
        if (buffer.length > 0) processLine(buffer)
      }
    } catch (error) {
      if (request.signal?.aborted || isAbortError(error)) throw error
      if (error instanceof HarnessError) throw error
      if (timeoutSignal.aborted) {
        throw new HarnessError('MODEL_TIMEOUT', `Model stream timed out after ${timeoutMs}ms`, {
          retryable: true,
        })
      }
      throw new HarnessError('MODEL_STREAM_ERROR', 'Failed to read model stream', { retryable: true })
    } finally {
      reader.releaseLock()
    }

    // Tool calls are emitted in index order; a missing id falls back to a
    // deterministic `call_<index>` so approval/tool events keep a stable key.
    const calls: ToolCall[] = [...toolCalls.entries()]
      .sort(([left], [right]) => left - right)
      .map(([index, entry]) => {
        let args: unknown = {}
        if (entry.args.trim().length > 0) {
          try {
            args = JSON.parse(entry.args)
          } catch {
            throw new HarnessError('MODEL_STREAM_ERROR', `Invalid JSON arguments for tool call #${index}`)
          }
        }
        return {
          id: entry.id ?? `call_${index}`,
          name: entry.name ?? '',
          arguments: args,
          status: 'pending' as const,
        }
      })

    // An empty completion is a provider failure; treat it as an error instead of
    // recording a silent empty assistant turn.
    if (content.length === 0 && calls.length === 0) {
      throw new HarnessError('MODEL_EMPTY_OUTPUT', 'Model returned no content or tool calls')
    }

    const finalUsage = usage ?? { inputTokens: 0, outputTokens: 0, totalTokens: 0 }
    if (!usage) onEvent({ type: 'usage', ...finalUsage })

    return {
      content,
      ...(reasoning ? { reasoning } : {}),
      toolCalls: calls,
      finishReason: finishReason ?? (calls.length > 0 ? 'tool_calls' : 'stop'),
      usage: finalUsage,
    }
  }
}

function toOpenAiMessage(message: LlmMessage): Record<string, unknown> {
  const hasToolCalls = message.toolCalls !== undefined && message.toolCalls.length > 0
  return {
    role: message.role,
    content: message.content.length > 0 || !hasToolCalls ? message.content : null,
    ...(hasToolCalls
      ? {
          tool_calls: message.toolCalls?.map((call) => ({
            id: call.id,
            type: 'function',
            function: { name: call.name, arguments: JSON.stringify(call.arguments) },
          })),
        }
      : {}),
    ...(message.toolCallId !== undefined ? { tool_call_id: message.toolCallId } : {}),
  }
}

function mapFinishReason(value: string, hasToolCalls: boolean): FinishReason {
  if (
    value === 'stop' ||
    value === 'tool_calls' ||
    value === 'length' ||
    value === 'content_filter' ||
    value === 'error'
  ) {
    return value
  }
  if (value === 'function_call') return 'tool_calls'
  return hasToolCalls ? 'tool_calls' : 'stop'
}

function numberOr(...values: unknown[]): number {
  for (const value of values) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return 0
}
