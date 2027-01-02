import type {
  ApprovalMode,
  DesktopApproval,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopTool,
  DesktopWorkspace,
} from '../../../chat/index.js'

const TOKEN_KEY = 'sbh_server_token'

/** Token kept in localStorage after the user passes the token gate. */
export function readStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

/** Stores a trimmed token so it can be attached to later REST and SSE requests. */
export function storeToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token.trim())
}

/** Decision body accepted by `/runs/:id/approvals`. */
export type ApprovalDecision = 'allow_once' | 'deny'

/** fetch wrapper: adds the stored bearer token and turns `{ error }` JSON responses into Error(message). */
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { Authorization: `Bearer ${readStoredToken()}`, ...init?.headers },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }))
    throw new Error((body as { error?: string }).error ?? `HTTP ${response.status}`)
  }
  return (await response.json()) as T
}

/** REST endpoints used by the web client; every call attaches the stored bearer token. */
export const api = {
  listWorkspaces: (): Promise<DesktopWorkspace[]> => request('/workspaces'),
  listSessions: (workspaceId: string): Promise<DesktopChatSession[]> =>
    request(`/sessions?workspaceId=${encodeURIComponent(workspaceId)}`),
  createSession: (workspaceId: string): Promise<DesktopChatSession> =>
    request('/sessions', { method: 'POST', body: JSON.stringify({ workspaceId }) }),
  deleteSession: (id: string): Promise<void> =>
    request(`/sessions/${id}/actions`, { method: 'POST', body: JSON.stringify({ type: 'delete' }) }),
  listMessages: (sessionId: string): Promise<DesktopChatMessage[]> => request(`/sessions/${sessionId}/messages`),
  startRun: (sessionId: string, prompt: string, mode: ApprovalMode = 'ask'): Promise<{ executionId: string }> =>
    request(`/sessions/${sessionId}/runs`, { method: 'POST', body: JSON.stringify({ prompt, mode }) }),
  decideApproval: (executionId: string, id: string, decision: ApprovalDecision): Promise<void> =>
    request(`/runs/${executionId}/approvals`, { method: 'POST', body: JSON.stringify({ id, decision }) }),
  cancelRun: (executionId: string): Promise<void> => request(`/runs/${executionId}/cancel`, { method: 'POST' }),
}

/** Callbacks wired to the SSE subscription in `subscribeEvents`. */
export interface ChatStreamHandlers {
  onEvent: (event: DesktopChatEvent) => void
  onFinished: () => void
  /** The stream is subscribed and receiving events; safe to start a run. */
  onReady?: () => void
  onError?: () => void
}

/**
 * Subscribes to the server SSE channel for one session; returns a close handle.
 * Protocol: the server first sends `ready` (the subscription is live), then
 * `chat` frames carrying `{ executionId, event }`. `run_finished` calls
 * `onFinished` only for the execution currently producing frames. The stream
 * is closed on error (no auto-reconnect) and `onError` lets the UI re-gate
 * sending.
 */
export function subscribeEvents(sessionId: string, handlers: ChatStreamHandlers): () => void {
  const source = new EventSource(
    `/events?sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(readStoredToken())}`,
  )
  // Last execution id seen on a chat frame; used to ignore stale run_finished events.
  let running = ''
  source.addEventListener('ready', () => handlers.onReady?.())
  source.addEventListener('chat', (raw) => {
    const message = JSON.parse((raw as MessageEvent<string>).data) as { executionId: string; event: DesktopChatEvent }
    if (message.event.type === 'run_finished') {
      if (running === message.executionId || running === '') {
        running = ''
        handlers.onFinished()
      }
      return
    }
    running = message.executionId
    handlers.onEvent(message.event)
  })
  source.onerror = () => {
    source.close()
    handlers.onError?.()
  }
  return () => source.close()
}

export type {
  ApprovalMode,
  DesktopApproval,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopTool,
  DesktopWorkspace,
}
