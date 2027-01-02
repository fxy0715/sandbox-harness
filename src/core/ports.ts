import type { HarnessEvent } from './types.js'

/** Event payload without the store-assigned `seq`; append() fills it in. */
export type NewHarnessEvent = Omit<HarnessEvent, 'seq'>

/** Append-only event persistence port (in-memory, JSONL and MySQL implementations exist). */
export interface EventStore {
  append(event: NewHarnessEvent): Promise<HarnessEvent>
  read(sessionId: string): Promise<HarnessEvent[]>
}
