import type {
  ApprovalResolvedPayload,
  HarnessEvent,
  Message,
  Run,
  RunStartedPayload,
  Session,
  ToolCall,
  ToolCompletedPayload,
  ToolStartedPayload,
} from '../core/types.js'

/**
 * Projection rebuilt from an event log. `run`/`toolCall` statuses reflect only
 * what the events say; detecting in-flight runs at restart is `recoverSnapshot`'s job.
 */
export interface ReplayedState {
  session: Session | null
  runs: Run[]
  messages: Message[]
  toolCalls: ToolCall[]
  lastSeq: number
}

/**
 * Deterministically folds events (sorted by seq) into session, run, message and
 * tool-call projections. Pure: it never appends events and tolerates unknown
 * event types. Approval resolutions set a call to approved/denied; tool.completed
 * does not override a denied call.
 */
export function replayEvents(events: HarnessEvent[]): ReplayedState {
  let session: Session | null = null
  const runs = new Map<string, Run>()
  const messages: Message[] = []
  const toolCalls = new Map<string, ToolCall>()
  let lastSeq = 0

  const ordered = [...events].sort((left, right) => left.seq - right.seq)

  for (const event of ordered) {
    lastSeq = Math.max(lastSeq, event.seq)

    switch (event.type) {
      case 'session.created': {
        session = { ...(event.payload as Session) }
        break
      }
      case 'run.started': {
        const payload = event.payload as RunStartedPayload
        runs.set(payload.run.id, { ...payload.run })
        break
      }
      case 'message.appended': {
        messages.push({ ...(event.payload as Message) })
        break
      }
      case 'tool.requested': {
        const call = event.payload as ToolCall
        toolCalls.set(call.id, { ...call })
        break
      }
      case 'tool.started': {
        const payload = event.payload as ToolStartedPayload
        const call = toolCalls.get(payload.callId)
        if (call) call.status = 'running'
        break
      }
      case 'tool.completed': {
        const payload = event.payload as ToolCompletedPayload
        const call = toolCalls.get(payload.result.callId)
        if (call && call.status !== 'denied') {
          call.status = payload.result.isError ? 'failed' : 'succeeded'
        }
        break
      }
      case 'approval.resolved': {
        const payload = event.payload as ApprovalResolvedPayload
        const call = toolCalls.get(payload.callId)
        if (call) call.status = payload.decision === 'allow_once' ? 'approved' : 'denied'
        break
      }
      case 'run.completed': {
        updateRun(runs, event.runId, 'completed', event.createdAt)
        break
      }
      case 'run.failed': {
        updateRun(runs, event.runId, 'failed', event.createdAt)
        break
      }
      case 'run.cancelled': {
        updateRun(runs, event.runId, 'cancelled', event.createdAt)
        break
      }
      case 'run.interrupted': {
        updateRun(runs, event.runId, 'interrupted', event.createdAt)
        break
      }
      default:
        break
    }
  }

  return {
    session,
    runs: [...runs.values()],
    messages,
    toolCalls: [...toolCalls.values()],
    lastSeq,
  }
}

function updateRun(runs: Map<string, Run>, runId: string | undefined, status: Run['status'], endedAt: string): void {
  if (!runId) return
  const run = runs.get(runId)
  if (!run) return
  run.status = status
  run.endedAt = endedAt
}
