import { randomUUID } from 'node:crypto'
import {
  redactSensitive,
  summarizeValue,
  type ApprovalDecision,
  type ApprovalRequest,
  type ApprovalRequestedPayload,
  type ApprovalResolvedPayload,
  type HarnessEvent,
  type ToolCall,
  type ToolCompletedPayload,
} from '../core/index.js'
import type { DesktopApproval, DesktopChatMessage, DesktopTool } from './protocol.js'
import { ChatError } from './errors.js'

const APPROVAL_TIMEOUT = 5 * 60_000
const MAX_PREVIEW = 4096

/**
 * One pending approval at a time per run. Publishes the redacted request to the
 * transport (null dismisses it), auto-denies after five minutes, and resolves
 * the loop's approval handler with allow_once or deny.
 */
export class ApprovalGate {
  private pending?: { id: string; resolve: (decision: ApprovalDecision) => void }

  constructor(private readonly publish: (request: DesktopApproval | null) => void) {}

  /** Shows the approval prompt and waits for decide()/deny() (or the timeout). */
  async ask(workspace: string, request: ApprovalRequest): Promise<ApprovalDecision> {
    if (this.pending) throw new ChatError('conflict', '已有待审批的调用')
    const id = randomUUID()
    const args = JSON.stringify(redactSensitive(request.call.arguments), null, 2) ?? 'null'
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await new Promise<ApprovalDecision>((resolve) => {
        this.pending = { id, resolve }
        timer = setTimeout(() => this.deny(), APPROVAL_TIMEOUT)
        const notice =
          request.review === 'manual'
            ? '模型建议由你确认'
            : request.review === 'restricted'
              ? '超出自动审批范围，请手动确认'
              : request.review === 'unavailable'
                ? '风险评估未完成，请手动确认'
                : undefined
        this.publish({ id, workspace, name: request.toolName, args, ...(notice ? { notice } : {}) })
      })
    } finally {
      clearTimeout(timer)
      delete this.pending
      this.publish(null)
    }
  }

  /** Accepts a decision only for the currently pending request id. */
  decide(id: unknown, decision: unknown): void {
    if (!this.pending || this.pending.id !== id || (decision !== 'allow_once' && decision !== 'deny')) {
      throw new ChatError('invalid_input', '审批已失效或参数无效')
    }
    this.pending.resolve(decision)
    delete this.pending
  }

  /** Denies the pending request (used on timeout and abort). */
  deny(): void {
    if (this.pending) this.decide(this.pending.id, 'deny')
  }
}

// AgentLoop processes one tool at a time within a run. Use event IDs because
// providers may reuse the same call ID across turns.
export class ToolProjection {
  private readonly active = new Map<string, DesktopTool>()

  update(event: HarnessEvent): DesktopTool | undefined {
    const run = event.runId ?? ''
    if (event.type === 'tool.requested') {
      const call = event.payload as ToolCall
      const tool: DesktopTool = {
        id: event.id,
        name: call.name,
        args: summarizeValue(call.arguments, 1024),
        state: 'pending',
      }
      this.active.set(run, tool)
      return tool
    }
    const tool = this.active.get(run)
    if (!tool) return
    switch (event.type) {
      case 'approval.requested':
        tool.state = (event.payload as ApprovalRequestedPayload).assisted ? 'reviewing' : 'waiting'
        break
      case 'approval.resolved':
        if ((event.payload as ApprovalResolvedPayload).fullAccess) tool.fullAccess = true
        if ((event.payload as ApprovalResolvedPayload).review === 'low') tool.autoApproved = true
        tool.state = (event.payload as ApprovalResolvedPayload).decision === 'deny' ? 'denied' : 'pending'
        break
      case 'tool.started':
        tool.state = 'running'
        break
      case 'tool.completed': {
        const { result, durationMs } = event.payload as ToolCompletedPayload
        if (tool.state !== 'denied') tool.state = result.isError ? 'failed' : 'completed'
        const output = String(redactSensitive(result.content))
        tool.output = output.slice(0, MAX_PREVIEW)
        tool.truncated = result.truncated || output.length > MAX_PREVIEW
        tool.durationMs = durationMs
        this.active.delete(run)
        break
      }
      default:
        return
    }
    return tool
  }
}

/**
 * Rebuilds tool cards from persisted tool/approval events for the transcript.
 * Calls that never reached a terminal state are shown as `interrupted` rather
 * than being re-opened for approval.
 */
export function toolHistory(events: HarnessEvent[]): DesktopChatMessage[] {
  const projection = new ToolProjection()
  const messages: DesktopChatMessage[] = []
  for (const event of events) {
    const tool = projection.update(event)
    if (tool && event.type === 'tool.requested') {
      messages.push({
        id: event.id,
        sessionId: event.sessionId,
        runId: event.runId ?? '',
        seq: event.seq,
        role: 'tool',
        content: [],
        createdAt: event.createdAt,
        tool,
      })
    }
  }
  for (const { tool } of messages) {
    if (tool && ['pending', 'running', 'waiting', 'reviewing'].includes(tool.state)) tool.state = 'interrupted'
  }
  return messages
}
