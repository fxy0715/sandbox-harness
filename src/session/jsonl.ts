import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { EventStore, NewHarnessEvent } from '../core/ports.js'
import type { HarnessEvent } from '../core/types.js'

/**
 * Append-only JSONL store: one `<dataDir>/<sessionId>.jsonl` file per session.
 * Appends for the same session are serialized through a promise chain; each
 * append re-reads the file to allocate the next `seq` (single-process design).
 * A missing file reads as an empty log.
 */
export class JsonlEventStore implements EventStore {
  private readonly queues = new Map<string, Promise<unknown>>()

  constructor(private readonly dataDir: string) {}

  async append(event: NewHarnessEvent): Promise<HarnessEvent> {
    const previous = this.queues.get(event.sessionId) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const events = await this.read(event.sessionId)
        const seq = (events.at(-1)?.seq ?? 0) + 1
        const stored: HarnessEvent = { ...event, seq }

        await mkdir(this.dataDir, { recursive: true })
        await appendFile(this.filePath(event.sessionId), `${JSON.stringify(stored)}\n`, 'utf8')
        return stored
      })

    this.queues.set(event.sessionId, next)

    try {
      return await next
    } finally {
      if (this.queues.get(event.sessionId) === next) {
        this.queues.delete(event.sessionId)
      }
    }
  }

  async read(sessionId: string): Promise<HarnessEvent[]> {
    try {
      const content = await readFile(this.filePath(sessionId), 'utf8')
      return content
        .split('\n')
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as HarnessEvent)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
  }

  private filePath(sessionId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
      throw new Error('Invalid session id')
    }

    return join(this.dataDir, `${sessionId}.jsonl`)
  }
}
