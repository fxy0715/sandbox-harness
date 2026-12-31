import type { HarnessEvent } from './types.js'

export type NewHarnessEvent = Omit<HarnessEvent, 'seq'>

export interface EventStore {
  append(event: NewHarnessEvent): Promise<HarnessEvent>
  read(sessionId: string): Promise<HarnessEvent[]>
}
