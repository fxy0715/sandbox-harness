import { parseArgs } from 'node:util'

import { startChatServer } from '../server/index.js'
import { USAGE } from './usage.js'

/** `serve [--port <n>]`: starts the local HTTP/SSE chat server and blocks until Ctrl+C. */
export function serveCommand(args: string[]): void {
  let parsed
  try {
    parsed = parseArgs({ args, options: { port: { type: 'string' }, help: { type: 'boolean', short: 'h' } } })
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
    return
  }
  if (parsed.values.help) {
    console.log(USAGE)
    return
  }
  const port =
    typeof parsed.values.port === 'string' && parsed.values.port.trim().length > 0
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
    void server.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    )
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
}
