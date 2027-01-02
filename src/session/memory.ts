import type { EventStore, NewHarnessEvent } from '../core/ports.js'
import type { HarnessEvent } from '../core/types.js'

/** In-memory EventStore used by unit tests and the CLI. */
export class MemoryEventStore implements EventStore {
  private readonly sessions = new Map<string, HarnessEvent[]>()

  async append(event: NewHarnessEvent): Promise<HarnessEvent> {
    const events = this.sessions.get(event.sessionId) ?? []
    const seq = (events.at(-1)?.seq ?? 0) + 1
    const stored: HarnessEvent = { ...event, seq }

    events.push(stored)
    this.sessions.set(event.sessionId, events)
    return stored
  }

  async read(sessionId: string): Promise<HarnessEvent[]> {
    return [...(this.sessions.get(sessionId) ?? [])]
  }
}
