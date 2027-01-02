import type { Interface } from 'node:readline'

/** Serialized line prompt: each `ask` resolves with the next input line, or null on EOF/close. */
export interface LineQueue {
  ask(promptText: string): Promise<string | null>
}

/** Turns a readline interface into a serialized ask() helper; close resolves null. */
export function createLineQueue(rl: Interface): LineQueue {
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
