import { resolve } from 'node:path'
import { createInterface, type Interface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import {
  AgentLoop,
  createJsonLogger,
  SessionService,
  type ApprovalHandler,
  type HarnessEvent,
  type Message,
  type PermissionPolicy,
  type ToolCall,
  type ToolCompletedPayload,
} from '../core/index.js'
import {
  createDefaultFakeAdapter,
  createOpenAiCompatibleAdapterFromEnv,
  resolveDefaultModel,
  type LlmAdapter,
  type LlmMessage,
  type LlmStreamEvent,
} from '../llm/index.js'
import { createBuiltInToolRegistry } from '../tools/index.js'
import { MemoryEventStore } from '../session/index.js'
import { startChatServer } from '../server/index.js'

const USAGE = [
  'Usage: sandbox-harness run [--cwd <dir>] [--model <name|fake>] [--policy readOnly|workspaceWrite] [--interactive] [prompt...]',
  '       sandbox-harness serve [--port <n>]',
  '',
  'Default model: SANDBOX_HARNESS_MODEL, or Auto when ONEROUTER_CMAIOT_API_KEY is set, else fake.',
  'cmaiot provider: SANDBOX_HARNESS_PROVIDER=cmaiot, base URL https://onerouter.cmaiot.cn/v1.',
  'Other providers: SANDBOX_HARNESS_API_KEY and optionally SANDBOX_HARNESS_BASE_URL.',
  'With no prompt, run enters interactive mode.',
].join('\n')

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2)
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.log(USAGE)
    return
  }

  const [command, ...rest] = args

  if (command === 'serve') {
    let parsed
    try {
      parsed = parseArgs({ args: rest, options: { port: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
      return
    }
    if (parsed.values.help) {
      console.log(USAGE)
      return
    }
    const port = typeof parsed.values.port === 'string' && parsed.values.port.trim().length > 0
      ? parsed.values.port.trim()
      : undefined
    const server = startChatServer({
      ...process.env,
      ...(port ? { SANDBOX_HARNESS_SERVER_PORT: port } : {}),
    })
    console.log(`Chat server ready at http://${server.hostname}:${server.port}`)
    console.log('Pass this token as "Authorization: Bearer <token>" (or ?token= for SSE).')
    console.log('Press Ctrl+C to stop.')
    let stopping = false
    const stop = (): void => {
      if (stopping) return
      stopping = true
      void server.stop().then(() => process.exit(0), () => process.exit(1))
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    return
  }

  if (command !== 'run') {
    console.error(`Unsupported command: ${command ?? ''}\n${USAGE}`)
    process.exitCode = 1
    return
  }

  let parsed
  try {
    parsed = parseArgs({
      args: rest,
      options: {
        cwd: { type: 'string' },
        model: { type: 'string' },
        policy: { type: 'string' },
        interactive: { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
    })
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }

  if (parsed.values.help) {
    console.log(USAGE)
    return
  }

  const prompt = parsed.positionals.join(' ').trim()
  const interactive = parsed.values.interactive === true || prompt.length === 0
  const model = parsed.values.model ?? resolveDefaultModel(process.env)
  const policy = (parsed.values.policy ?? 'readOnly') as PermissionPolicy

  if (policy !== 'readOnly' && policy !== 'workspaceWrite') {
    console.error(`Unsupported policy: ${policy}. Use readOnly or workspaceWrite.`)
    process.exitCode = 1
    return
  }

  let createLlm: () => LlmAdapter
  if (model === 'fake') {
    createLlm = () => createDefaultFakeAdapter()
  } else {
    let realLlm: LlmAdapter
    try {
      realLlm = createOpenAiCompatibleAdapterFromEnv(process.env, model)
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error))
      process.exitCode = 1
      return
    }
    createLlm = () => realLlm
  }

  const workspaceRoot = resolve(parsed.values.cwd ?? process.cwd())
  const logger = createJsonLogger()
  const events = new MemoryEventStore()
  const sessionService = new SessionService(events)
  const session = await sessionService.create({
    workspaceRoot,
    title: (prompt || 'Interactive session').slice(0, 60),
    defaultModel: model,
  })

  const controller = new AbortController()
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const input = createLineQueue(rl)
  let streamedText = false

  const renderEvent = (event: HarnessEvent): void => {
    if (event.type === 'model.delta') {
      const delta = event.payload as LlmStreamEvent
      if (delta.type === 'text_delta' && delta.text) {
        process.stdout.write(delta.text)
        streamedText = true
      } else if (delta.type === 'reasoning_delta' && delta.text) {
        process.stderr.write(`[thinking] ${delta.text}\n`)
      }
      return
    }

    if (event.type === 'tool.requested') {
      const call = event.payload as ToolCall
      process.stderr.write(`[tool] ${call.name}\n`)
      return
    }

    if (event.type === 'tool.completed') {
      const payload = event.payload as ToolCompletedPayload
      process.stderr.write(
        `[tool] ${payload.result.isError ? 'failed' : 'done'}${payload.result.truncated ? ' (truncated)' : ''} (${payload.durationMs}ms)\n`,
      )
    }
  }

  const approvalHandler: ApprovalHandler = async (request, signal) => {
    if (signal?.aborted) return 'deny'

    process.stderr.write(
      `\n[approval] ${request.toolName}: ${request.reason}\n  ${request.toolDescription}\n  arguments: ${request.argsSummary}\n`,
    )
    const answer = await input.ask('Allow once? (y/N) ')
    if (answer === null) return 'deny'
    return /^(y|yes)$/i.test(answer.trim()) ? 'allow_once' : 'deny'
  }

  const tools = createBuiltInToolRegistry()
  const createLoop = (): AgentLoop =>
    new AgentLoop({
      llm: createLlm(),
      tools,
      events,
      policy,
      approvalHandler,
      logger,
      onEvent: renderEvent,
    })

  const handleSigint = (): void => {
    controller.abort()
    rl.close()
  }
  process.once('SIGINT', handleSigint)
  rl.on('SIGINT', handleSigint)

  let history: LlmMessage[] | undefined
  let exitCode = 0

  const runOnce = async (text: string): Promise<'continue' | 'stop'> => {
    streamedText = false
    const result = await createLoop().run({
      session,
      prompt: text,
      signal: controller.signal,
      ...(history ? { history } : {}),
    })

    if (streamedText) {
      process.stdout.write('\n')
    } else {
      const finalText = extractText(result.finalMessage)
      if (finalText) console.log(finalText)
    }
    history = result.conversation.slice(1)

    if (result.run.status !== 'completed') {
      console.error(
        `Run ${result.run.status}: ${result.error?.code ?? 'UNKNOWN'} ${result.error?.message ?? ''}`.trim(),
      )
      exitCode = 1
      if (result.run.status === 'cancelled') return 'stop'
    }
    return 'continue'
  }

  try {
    if (prompt) {
      const status = await runOnce(prompt)
      if (status === 'stop') return
    }

    if (interactive && !controller.signal.aborted) {
      while (!controller.signal.aborted) {
        const line = await input.ask('> ')
        if (line === null) break

        const text = line.trim()
        if (!text) continue
        if (text === '/exit' || text === 'exit' || text === 'quit') break

        const status = await runOnce(text)
        if (status === 'stop') break
      }
    }
  } finally {
    process.off('SIGINT', handleSigint)
    rl.close()
    process.exitCode = exitCode
  }
}

function createLineQueue(rl: Interface): { ask(promptText: string): Promise<string | null> } {
  const queued: string[] = []
  const waiters: Array<(value: string | null) => void> = []
  let closed = false

  rl.on('line', (line) => {
    const waiter = waiters.shift()
    if (waiter) waiter(line)
    else queued.push(line)
  })
  rl.on('close', () => {
    closed = true
    while (waiters.length > 0) {
      waiters.shift()?.(null)
    }
  })

  return {
    ask(promptText: string): Promise<string | null> {
      process.stdout.write(promptText)
      if (queued.length > 0) return Promise.resolve(queued.shift() as string)
      if (closed) return Promise.resolve(null)
      return new Promise((resolveAnswer) => {
        waiters.push(resolveAnswer)
      })
    },
  }
}

function extractText(message: Message | undefined): string {
  return (
    message?.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('') ?? ''
  )
}

const isDirectRun =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])

if (isDirectRun) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
