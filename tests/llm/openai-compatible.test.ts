import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { HarnessError } from '../../src/core/index.js'
import {
  CMAIOT_BASE_URL,
  listAvailableModels,
  loadOpenAiCompatibleConfig,
  OpenAiCompatibleAdapter,
  resolveDefaultModel,
  type LlmStreamEvent,
} from '../../src/llm/index.js'

const servers: Server[] = []

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        }),
    ),
  )
})

async function listen(
  handler: (requestBody: string, response: import('node:http').ServerResponse) => void,
): Promise<{ baseUrl: string; requests: string[] }> {
  const requests: string[] = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8')
    })
    request.on('end', () => {
      requests.push(body)
      handler(body, response)
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as AddressInfo
  return { baseUrl: `http://127.0.0.1:${address.port}/v1`, requests }
}

function adapterFor(baseUrl: string): OpenAiCompatibleAdapter {
  return new OpenAiCompatibleAdapter({ apiKey: 'sk-test-secret', baseUrl, timeoutMs: 5000 })
}

describe('OpenAiCompatibleAdapter', () => {
  it('parses SSE deltas, tool call fragments, usage and [DONE]', async () => {
    const { baseUrl, requests } = await listen((_body, response) => {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write('data: {"choices":[{"delta":{"reasoning_content":"plan ","content":"Hel"}}]}\n\n')
      response.write(
        'data: {"choices":[{"delta":{"content":"lo","tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}\n\n',
      )
      response.write(
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"hello.txt\\"}"}}]}}]}\n\n',
      )
      response.write(
        'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n',
      )
      response.write('data: [DONE]\n\n')
      response.end()
    })

    const events: LlmStreamEvent[] = []
    const result = await adapterFor(baseUrl).streamChat(
      {
        model: 'test-model',
        messages: [{ role: 'user', content: 'read a file' }],
        tools: [
          {
            name: 'read_file',
            description: 'read a file',
            inputSchema: { type: 'object', properties: { path: { type: 'string' } } },
          },
        ],
      },
      (event) => events.push(event),
    )

    expect(result.content).toBe('Hello')
    expect(result.reasoning).toBe('plan ')
    expect(result.finishReason).toBe('tool_calls')
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5, totalTokens: 15 })
    expect(result.toolCalls).toEqual([
      {
        id: 'call_1',
        name: 'read_file',
        arguments: { path: 'hello.txt' },
        status: 'pending',
      },
    ])
    expect(events.map((event) => event.type)).toContain('text_delta')
    expect(events.map((event) => event.type)).toContain('tool_call_delta')
    expect(events.map((event) => event.type)).toContain('usage')

    const body = JSON.parse(requests[0] ?? '{}') as {
      stream: boolean
      messages: unknown[]
      tools: Array<{ type: string; function: { name: string } }>
    }
    expect(body.stream).toBe(true)
    expect(body.messages).toHaveLength(1)
    expect(body.tools[0]?.function.name).toBe('read_file')
  })

  it('turns an SSE error object in HTTP 200 into a controlled error without raw body', async () => {
    const { baseUrl } = await listen((_body, response) => {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write(
        'data: {"error":{"message":"super-secret-provider-detail","type":"rate_limit_exceeded"}}\n\n',
      )
      response.end()
    })

    const error = await adapterFor(baseUrl)
      .streamChat({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] }, () => undefined)
      .catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HarnessError)
    expect((error as HarnessError).code).toBe('MODEL_STREAM_ERROR')
    expect((error as Error).message).toContain('rate_limit_exceeded')
    expect((error as Error).message).not.toContain('super-secret-provider-detail')
  })

  it('maps HTTP failures to retryable controlled errors without reading the body', async () => {
    const { baseUrl } = await listen((_body, response) => {
      response.writeHead(429, { 'Content-Type': 'application/json' })
      response.end('{"error":"super-secret-limiter-detail"}')
    })

    const error = await adapterFor(baseUrl)
      .streamChat({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] }, () => undefined)
      .catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HarnessError)
    expect((error as HarnessError).code).toBe('MODEL_HTTP_ERROR')
    expect((error as HarnessError).retryable).toBe(true)
    expect((error as Error).message).not.toContain('super-secret-limiter-detail')
  })

  it('rejects a stream with no content and no tool calls', async () => {
    const { baseUrl } = await listen((_body, response) => {
      response.writeHead(200, { 'Content-Type': 'text/event-stream' })
      response.write('data: [DONE]\n\n')
      response.end()
    })

    const error = await adapterFor(baseUrl)
      .streamChat({ model: 'test-model', messages: [{ role: 'user', content: 'hi' }] }, () => undefined)
      .catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(HarnessError)
    expect((error as HarnessError).code).toBe('MODEL_EMPTY_OUTPUT')
  })

  it('loads API credentials and endpoint only from environment variables', () => {
    expect(() => loadOpenAiCompatibleConfig({})).toThrowError(
      expect.objectContaining({ code: 'MODEL_CONFIG_ERROR' }),
    )
    const config = loadOpenAiCompatibleConfig({
      SANDBOX_HARNESS_API_KEY: 'sk-test-secret',
      SANDBOX_HARNESS_BASE_URL: 'http://localhost:9999/v1/',
      SANDBOX_HARNESS_MODEL_TIMEOUT_MS: '2500',
    })
    expect(config.apiKey).toBe('sk-test-secret')
    expect(config.baseUrl).toBe('http://localhost:9999/v1')
    expect(config.timeoutMs).toBe(2500)
  })

  it('resolves the cmaiot provider preset and default model from environment variables', () => {
    expect(listAvailableModels({})).toEqual(['fake'])
    expect(resolveDefaultModel({})).toBe('fake')
    expect(resolveDefaultModel({ ONEROUTER_CMAIOT_API_KEY: 'cmaiot-key' })).toBe('Auto')
    expect(listAvailableModels({ ONEROUTER_CMAIOT_API_KEY: 'cmaiot-key' })).toEqual(
      expect.arrayContaining(['Auto', 'GLM-5.3-Flash', 'fake']),
    )
    expect(
      resolveDefaultModel({
        ONEROUTER_CMAIOT_API_KEY: 'cmaiot-key',
        SANDBOX_HARNESS_MODEL: 'Kimi-K2.6-CODING',
      }),
    ).toBe('Kimi-K2.6-CODING')

    expect(loadOpenAiCompatibleConfig({ ONEROUTER_CMAIOT_API_KEY: 'cmaiot-key' })).toMatchObject({
      apiKey: 'cmaiot-key',
      baseUrl: CMAIOT_BASE_URL,
    })
    expect(
      loadOpenAiCompatibleConfig({
        SANDBOX_HARNESS_PROVIDER: 'cmaiot',
        SANDBOX_HARNESS_API_KEY: 'generic-key',
        SANDBOX_HARNESS_BASE_URL: 'http://127.0.0.1:9999/v1/',
      }),
    ).toMatchObject({ apiKey: 'generic-key', baseUrl: 'http://127.0.0.1:9999/v1' })
    expect(resolveDefaultModel({ SANDBOX_HARNESS_PROVIDER: 'openai', SANDBOX_HARNESS_API_KEY: 'k' })).toBe('fake')
  })

  it('loads the workbuddy provider from the local WorkBuddy model configuration', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sandbox-harness-workbuddy-'))
    const file = join(dir, 'models.json')
    try {
      await writeFile(
        file,
        JSON.stringify([
          {
            id: 'Auto',
            url: 'http://127.0.0.1:1234/v1/chat/completions',
            apiKey: 'wb-test-key',
            useCustomProtocol: false,
          },
          {
            id: 'GLM-5.3-Flash',
            url: 'http://127.0.0.1:5678/v1/chat/completions',
            apiKey: 'wb-test-key-2',
          },
          {
            id: 'Encrypted-Model',
            url: 'http://127.0.0.1:4321/v1/chat/completions',
            apiKey: { $wbEncrypted: true, envelope: 'opaque' },
          },
        ]),
        'utf8',
      )
      const env: NodeJS.ProcessEnv = {
        SANDBOX_HARNESS_PROVIDER: 'workbuddy',
        SANDBOX_HARNESS_WORKBUDDY_MODELS_FILE: file,
      }

      expect(resolveDefaultModel(env)).toBe('Auto')
      expect(listAvailableModels(env)).toEqual([
        'Auto',
        'GLM-5.3-Flash',
        'Encrypted-Model',
        'fake',
      ])
      expect(loadOpenAiCompatibleConfig(env, 'GLM-5.3-Flash')).toMatchObject({
        apiKey: 'wb-test-key-2',
        baseUrl: 'http://127.0.0.1:5678/v1',
      })
      expect(() => loadOpenAiCompatibleConfig(env, 'missing-model')).toThrowError(
        expect.objectContaining({ code: 'MODEL_CONFIG_ERROR' }),
      )
      expect(() => loadOpenAiCompatibleConfig(env, 'Encrypted-Model')).toThrowError(
        expect.objectContaining({ code: 'MODEL_CONFIG_ERROR' }),
      )
      expect(
        loadOpenAiCompatibleConfig(
          { ...env, SANDBOX_HARNESS_API_KEY: 'env-fallback-key' },
          'Encrypted-Model',
        ),
      ).toMatchObject({
        apiKey: 'env-fallback-key',
        baseUrl: 'http://127.0.0.1:4321/v1',
      })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
})
