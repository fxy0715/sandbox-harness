import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { runCommand } from './run.js'
import { serveCommand } from './serve.js'
import { USAGE } from './usage.js'

export { USAGE }

/** Dispatches `serve` / `run`; a leading `--` (inserted by `pnpm dev -- ...`) is ignored. */
async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2)
  const args = rawArgs[0] === '--' ? rawArgs.slice(1) : rawArgs

  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.log(USAGE)
    return
  }

  const [command, ...rest] = args
  if (command === 'serve') {
    serveCommand(rest)
    return
  }
  if (command === 'run') {
    await runCommand(rest)
    return
  }

  console.error(`Unsupported command: ${command ?? ''}\n${USAGE}`)
  process.exitCode = 1
}

/** Guard so importing this module (tests, programmatic use) never triggers main(). */
const isDirectRun = process.argv[1] !== undefined && fileURLToPath(import.meta.url) === resolve(process.argv[1])

if (isDirectRun) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
