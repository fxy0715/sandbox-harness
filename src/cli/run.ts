import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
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
import { createLineQueue } from './line-queue.js'
import { USAGE } from './usage.js'

/** `run [options] [prompt...]`: single-shot or interactive CLI session. */
export async function runCommand(args: string[]): Promise<void> {
  let parsed
  try {
    parsed = parseArgs({
      args,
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
    // stdout carries only assistant text so output can be piped; tool status,
    // thinking and approval prompts go to stderr.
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
    // EOF (Ctrl+C closed readline) denies so an aborted run can unwind.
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
    // Drop the leading system message; each loop.run() re-adds it via buildInitialMessages.
    history = result.conversation.slice(1)

    if (result.run.status !== 'completed') {
      // Non-completed runs produce a non-zero exit code; cancellation stops an interactive session.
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

function extractText(message: Message | undefined): string {
  return (
    message?.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('') ?? ''
  )
}
