import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { AgentLoop, SessionService } from '../core/index.js'
import { createDefaultFakeAdapter } from '../llm/index.js'
import { createBuiltInToolRegistry } from '../tools/index.js'
import { MemoryEventStore } from '../session/index.js'

const USAGE = [
  'Usage: sandbox-harness run [--cwd <dir>] [--model fake] [--policy readOnly] <prompt...>',
  '',
  'M1 supports only the run command with the fake model and read-only tools.',
].join('\n')

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2)
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.log(USAGE)
    return
  }

  const [command, ...rest] = args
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
  if (!prompt) {
    console.error(`Missing prompt.\n${USAGE}`)
    process.exitCode = 1
    return
  }

  const model = parsed.values.model ?? 'fake'
  if (model !== 'fake') {
    console.error(`M1 only supports --model fake, received: ${model}`)
    process.exitCode = 1
    return
  }

  const policy = parsed.values.policy ?? 'readOnly'
  if (policy !== 'readOnly') {
    console.error(`M1 only supports --policy readOnly, received: ${policy}`)
    process.exitCode = 1
    return
  }

  const workspaceRoot = resolve(parsed.values.cwd ?? process.cwd())
  const events = new MemoryEventStore()
  const sessionService = new SessionService(events)
  const session = await sessionService.create({
    workspaceRoot,
    title: prompt.slice(0, 60),
    defaultModel: model,
  })

  const controller = new AbortController()
  const onSigint = (): void => controller.abort()
  process.once('SIGINT', onSigint)

  try {
    const loop = new AgentLoop({
      llm: createDefaultFakeAdapter(),
      tools: createBuiltInToolRegistry(),
      events,
    })
    const result = await loop.run({
      session,
      prompt,
      signal: controller.signal,
    })

    const finalText =
      result.finalMessage?.content
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join('') ?? ''

    if (finalText) console.log(finalText)

    if (result.run.status !== 'completed') {
      console.error(
        `Run ${result.run.status}: ${result.error?.code ?? 'UNKNOWN'} ${result.error?.message ?? ''}`.trim(),
      )
      process.exitCode = 1
    }
  } finally {
    process.off('SIGINT', onSigint)
  }
}

const isDirectRun =
  process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])

if (isDirectRun) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
