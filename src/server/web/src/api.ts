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

export function readStoredToken(): string {
  return localStorage.getItem(TOKEN_KEY) ?? ''
}

export function storeToken(token: string): void {
  localStorage.setItem(TOKEN_KEY, token.trim())
}

export type ApprovalDecision = 'allow_once' | 'deny'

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

export interface ChatStreamHandlers {
  onEvent: (event: DesktopChatEvent) => void
  onFinished: () => void
  /** The stream is subscribed and receiving events; safe to start a run. */
  onReady?: () => void
  onError?: () => void
}

/** Subscribes to the server SSE channel for one session; returns a close handle. */
export function subscribeEvents(sessionId: string, handlers: ChatStreamHandlers): () => void {
  const source = new EventSource(
    `/events?sessionId=${encodeURIComponent(sessionId)}&token=${encodeURIComponent(readStoredToken())}`,
  )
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
