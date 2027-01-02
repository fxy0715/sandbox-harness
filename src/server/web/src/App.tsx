import { useCallback, useEffect, useRef, useState } from 'react'

import { appendStep, type Step } from '../../../chat/answer-steps.js'
import {
  api,
  readStoredToken,
  storeToken,
  subscribeEvents,
  type ApprovalMode,
  type DesktopApproval,
  type DesktopChatMessage,
  type DesktopChatSession,
  type DesktopWorkspace,
} from './api.js'
import { ApprovalDialog } from './components/ApprovalDialog.js'
import { HistoryMessage, StreamingText } from './components/MessageItem.js'
import { Sidebar } from './components/Sidebar.js'
import { TokenGate } from './components/TokenGate.js'
import { ToolCard } from './components/ToolCard.js'

/**
 * Web chat client: token gate, workspace/session sidebar, transcript with
 * streamed steps and the approval dialog. Metadata and history are loaded via
 * REST; a per-session SSE subscription pushes streaming events. Sending is
 * blocked until the subscription's `ready` frame arrives (see `streamReady`)
 * so approval/delta events of a new run can never be missed.
 */
export function App() {
  const [token, setToken] = useState(readStoredToken())
  const [workspaces, setWorkspaces] = useState<DesktopWorkspace[]>([])
  const [workspaceId, setWorkspaceId] = useState('')
  const [sessions, setSessions] = useState<DesktopChatSession[]>([])
  const [activeId, setActiveId] = useState('')
  const [messages, setMessages] = useState<DesktopChatMessage[]>([])
  const [steps, setSteps] = useState<Step[]>([])
  const [runningId, setRunningId] = useState('')
  const [approval, setApproval] = useState<DesktopApproval | null>(null)
  const [input, setInput] = useState('')
  const [error, setError] = useState('')
  // A run may only start once the SSE subscription for its session is live;
  // otherwise early events (approval, deltas) would be dropped.
  const [streamReady, setStreamReady] = useState(false)
  const closeStreamRef = useRef<(() => void) | null>(null)

  const runIdRef = useRef('')

  const refreshSessions = useCallback(async (wid: string): Promise<void> => {
    if (!wid) return
    try {
      const list = await api.listSessions(wid)
      const visible = list.filter((session) => !session.archived)
      setSessions([...visible.filter((session) => session.pinned), ...visible.filter((session) => !session.pinned)])
    } catch (cause) {
      setError(String((cause as Error).message))
    }
  }, [])

  const openSession = useCallback(
    async (sessionId: string): Promise<void> => {
      closeStreamRef.current?.()
      closeStreamRef.current = null
      setStreamReady(false)
      setApproval(null)
      setSteps([])
      runIdRef.current = ''
      setRunningId('')
      setActiveId(sessionId)
      setMessages(await api.listMessages(sessionId))
      closeStreamRef.current = subscribeEvents(sessionId, {
        onReady: () => setStreamReady(true),
        onError: () => setStreamReady(false),
        onEvent: (event) => {
          if (event.type === 'approval' && event.request && runIdRef.current) {
            setApproval(event.request)
            return
          }
          if (event.type === 'session_title') {
            void refreshSessions(workspaceId)
            return
          }
          if (event.type === 'tool_update' || event.type === 'text_delta' || event.type === 'reasoning_delta') {
            setSteps((current) => appendStep(current, event))
          }
        },
        onFinished: () => {
          setApproval(null)
          runIdRef.current = ''
          setRunningId('')
          void api.listMessages(sessionId).then((list) => {
            setMessages(list)
            setSteps([])
          })
        },
      })
    },
    [refreshSessions, workspaceId],
  )

  useEffect(() => {
    if (!token) return
    void (async () => {
      try {
        const list = await api.listWorkspaces()
        setWorkspaces(list)
        const first = list[0]
        if (first) {
          setWorkspaceId(first.id)
          await refreshSessions(first.id)
        }
      } catch (cause) {
        setError(String((cause as Error).message))
      }
    })()
    return () => closeStreamRef.current?.()
  }, [token, refreshSessions])

  const sendMessage = async (): Promise<void> => {
    const text = input.trim()
    if (!text || !activeId || runningId || !streamReady) return
    setInput('')
    setSteps([])
    setError('')
    try {
      const { executionId } = await api.startRun(activeId, text, 'ask' as ApprovalMode)
      runIdRef.current = executionId
      setRunningId(executionId)
    } catch (cause) {
      setError(String((cause as Error).message))
    }
  }

  const createSession = async (): Promise<void> => {
    if (!workspaceId) return
    try {
      const session = await api.createSession(workspaceId)
      await refreshSessions(workspaceId)
      await openSession(session.id)
    } catch (cause) {
      setError(String((cause as Error).message))
    }
  }

  const removeSession = async (id: string): Promise<void> => {
    try {
      await api.deleteSession(id)
      if (activeId === id) {
        closeStreamRef.current?.()
        setStreamReady(false)
        setActiveId('')
        setMessages([])
        setSteps([])
      }
      await refreshSessions(workspaceId)
    } catch (cause) {
      setError(String((cause as Error).message))
    }
  }

  const decide = async (decision: 'allow_once' | 'deny'): Promise<void> => {
    if (!approval || !runningId) return
    const id = approval.id
    setApproval(null)
    try {
      await api.decideApproval(runningId, id, decision)
    } catch (cause) {
      setError(String((cause as Error).message))
    }
  }

  if (!token) {
    return (
      <TokenGate
        error={error}
        onConnect={(value) => {
          storeToken(value)
          setToken(value)
        }}
      />
    )
  }

  const activeSession = sessions.find((session) => session.id === activeId)

  return (
    <div className="layout">
      <Sidebar
        workspaces={workspaces}
        workspaceId={workspaceId}
        sessions={sessions}
        activeId={activeId}
        onWorkspaceChange={(id) => {
          setWorkspaceId(id)
          setActiveId('')
          setMessages([])
          setSteps([])
          void refreshSessions(id)
        }}
        onCreateSession={() => void createSession()}
        onOpenSession={(id) => void openSession(id)}
        onRemoveSession={(id) => void removeSession(id)}
      />

      <main className="chat">
        <header className="chat-head">
          <span data-testid="active-title">{activeSession?.title ?? '未选择会话'}</span>
          {activeSession && <span className="model">{activeSession.defaultModel}</span>}
        </header>

        <div className="messages" data-testid="messages">
          {messages.map((message) => (
            <HistoryMessage key={message.id} message={message} />
          ))}
          {steps.map((step, index) =>
            'id' in step ? (
              <ToolCard key={`step-${index}`} tool={step} />
            ) : (
              <StreamingText key={`step-${index}`} text={step.text} thinking={step.thinking} />
            ),
          )}
          {runningId && (
            <div className="running-hint" data-testid="running-hint">
              运行中…
            </div>
          )}
        </div>

        {approval && <ApprovalDialog approval={approval} onDecide={(decision) => void decide(decision)} />}

        <footer className="composer">
          <textarea
            data-testid="prompt-input"
            value={input}
            placeholder={activeId ? '输入消息，Enter 发送' : '先选择或新建会话'}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                void sendMessage()
              }
            }}
            disabled={!activeId || runningId.length > 0 || !streamReady}
          />
          {runningId ? (
            <button
              data-testid="cancel-run"
              onClick={() =>
                void api
                  .cancelRun(runningId)
                  .then(() => setError(''))
                  .catch((cause) => setError(String((cause as Error).message)))
              }
            >
              取消
            </button>
          ) : (
            <button
              data-testid="send"
              onClick={() => void sendMessage()}
              disabled={!activeId || !streamReady || input.trim().length === 0}
            >
              发送
            </button>
          )}
        </footer>
        {error && (
          <div className="error-banner" data-testid="error-banner">
            {error}
          </div>
        )}
      </main>
    </div>
  )
}
