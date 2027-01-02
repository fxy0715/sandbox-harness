import type { HarnessEvent, Run, ToolCall } from '../core/types.js'
import { replayEvents, type ReplayedState } from './replay.js'

/** Options for `recoverSnapshot`; the default timestamp is the last event's createdAt. */
export interface RecoveryOptions {
  /** Timestamp assigned to recovered runs as endedAt; defaults to the last event time. */
  now?: string
}

/** Replayed state plus the ids that recovery marked as interrupted. */
export interface RecoveredSnapshot extends ReplayedState {
  /** Run ids that lacked a terminal event and were marked interrupted. */
  recoveredRunIds: string[]
  /** Tool call ids that never reached a result and were marked interrupted. */
  interruptedToolCallIds: string[]
}

const UNRESOLVED_RUN_STATUSES: ReadonlySet<Run['status']> = new Set(['running', 'waiting_approval'])

// Tool calls that may have executed side effects but never reported a result are
// marked interrupted: the recovery itself never replays them (G5). Whether a call
// is safe to retry is a read-only-tool decision that belongs to the caller, which
// can consult the tool registry via the call name.
const UNRESOLVED_TOOL_STATUSES: ReadonlySet<ToolCall['status']> = new Set(['pending', 'approved', 'running'])

/**
 * Replays an event log and applies crash-recovery semantics (docs/tech/session.md §3):
 * runs without a terminal event become interrupted, and tool calls without a result
 * become interrupted. Messages written before the interruption are preserved by the
 * replay itself. Pure projection over the log — no synthetic events are appended, so
 * recovery is deterministic and idempotent for any number of restarts.
 */
export function recoverSnapshot(events: HarnessEvent[], options: RecoveryOptions = {}): RecoveredSnapshot {
  const state = replayEvents(events)
  const recoveredRunIds: string[] = []
  const interruptedToolCallIds: string[] = []
  const endedAt = options.now ?? events.at(-1)?.createdAt ?? state.session?.updatedAt ?? new Date().toISOString()

  for (const run of state.runs) {
    if (UNRESOLVED_RUN_STATUSES.has(run.status)) {
      run.status = 'interrupted'
      run.endedAt = endedAt
      recoveredRunIds.push(run.id)
    }
  }

  for (const call of state.toolCalls) {
    if (UNRESOLVED_TOOL_STATUSES.has(call.status)) {
      call.status = 'interrupted'
      interruptedToolCallIds.push(call.id)
    }
  }

  return { ...state, recoveredRunIds, interruptedToolCallIds }
}
