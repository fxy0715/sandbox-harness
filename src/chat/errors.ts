/**
 * Stable error codes surfaced by the chat service. Adapters map them to
 * transport responses: `not_found` → 404, everything else → 400. `conflict`
 * covers duplicate resources, `unsupported_model` an invalid model selection,
 * and `run_failed` carries the run's error code as the message prefix
 * (e.g. `MAX_TURNS_EXCEEDED: ...`).
 */
export type ChatErrorCode = 'not_found' | 'invalid_input' | 'conflict' | 'unsupported_model' | 'run_failed'

/** User-facing service error (Chinese message) raised by ChatService and ApprovalGate. */
export class ChatError extends Error {
  constructor(
    readonly code: ChatErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ChatError'
  }
}
