import { useCallback, useEffect, useRef, useState } from 'react'

import { appendStep, type Step } from '../../../chat/answer-steps.js'
import {
  api, readStoredToken, storeToken, subscribeEvents,
  type ApprovalMode, type DesktopApproval, type DesktopChatMessage,
  type DesktopChatSession, type DesktopTool, type DesktopWorkspace,
} from './api.js'

export function App() {
  const [token, setToken] = useState(readStoredToken())
  const [tokenDraft, setTokenDraft] = useState('')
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
  const closeStreamRef = useRef<(() => void) | null>(null)

  const runIdRef = useRef('')
  runIdRef.current = runningId

  const refreshSessions = useCallback(async (wid: string): Promise<void> => {
    if (!wid) return
    try {
      const list = await api.listSessions(wid)
      const visible = list.filter((session) => !session.archived)
      setSessions([...visible.filter((session) => session.pinned), ...visible.filter((session) => !session.pinned)])
    } catch (cause) { setError(String((cause as Error).message)) }
  }, [])

  const openSession = useCallback(async (sessionId: string): Promise<void> => {
    closeStreamRef.current?.()
    closeStreamRef.current = null
    setApproval(null)
    setSteps([])
    setRunningId('')
    setActiveId(sessionId)
    setMessages(await api.listMessages(sessionId))
    closeStreamRef.current = subscribeEvents(sessionId, {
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
        setRunningId('')
        void api.listMessages(sessionId).then((list) => {
          setMessages(list)
          setSteps([])
        })
      },
    })
  }, [refreshSessions, workspaceId])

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
      } catch (cause) { setError(String((cause as Error).message)) }
    })()
    return () => closeStreamRef.current?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  const sendMessage = async (): Promise<void> => {
    const text = input.trim()
    if (!text || !activeId || runningId) return
    setInput('')
    setSteps([])
    setError('')
    try {
      const { executionId } = await api.startRun(activeId, text, 'ask' as ApprovalMode)
      runIdRef.current = executionId
      setRunningId(executionId)
    } catch (cause) { setError(String((cause as Error).message)) }
  }

  const createSession = async (): Promise<void> => {
    if (!workspaceId) return
    try {
      const session = await api.createSession(workspaceId)
      await refreshSessions(workspaceId)
      await openSession(session.id)
    } catch (cause) { setError(String((cause as Error).message)) }
  }

  const removeSession = async (id: string): Promise<void> => {
    try {
      await api.deleteSession(id)
      if (activeId === id) {
        closeStreamRef.current?.()
        setActiveId('')
        setMessages([])
        setSteps([])
      }
      await refreshSessions(workspaceId)
    } catch (cause) { setError(String((cause as Error).message)) }
  }

  const decide = async (decision: 'allow_once' | 'deny'): Promise<void> => {
    if (!approval || !runningId) return
    const id = approval.id
    setApproval(null)
    try {
      await api.decideApproval(runningId, id, decision)
    } catch (cause) { setError(String((cause as Error).message)) }
  }

  if (!token) {
    return (
      <div className="token-gate" data-testid="token-gate">
        <h1>sandbox-harness Web</h1>
        <p>输入 `pnpm serve` 启动时打印的访问令牌。</p>
        <input
          data-testid="token-input"
          value={tokenDraft}
          onChange={(event) => setTokenDraft(event.target.value)}
          placeholder="访问令牌"
        />
        <button
          data-testid="token-submit"
          onClick={() => { storeToken(tokenDraft); setToken(tokenDraft) }}
          disabled={tokenDraft.trim().length === 0}
        >连接</button>
        {error && <p className="error">{error}</p>}
      </div>
    )
  }

  const activeSession = sessions.find((session) => session.id === activeId)

  return (
    <div className="layout">
      <aside className="sidebar" data-testid="sidebar">
        <div className="sidebar-head">
          <select
            data-testid="workspace-select"
            value={workspaceId}
            onChange={(event) => {
              setWorkspaceId(event.target.value)
              setActiveId('')
              setMessages([])
              setSteps([])
              void refreshSessions(event.target.value)
            }}
          >
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>{workspace.name}</option>
            ))}
          </select>
          <button data-testid="new-session" onClick={() => void createSession()} disabled={!workspaceId}>新建会话</button>
        </div>
        <ul className="session-list" data-testid="session-list">
          {sessions.map((session) => (
            <li
              key={session.id}
              className={session.id === activeId ? 'active' : ''}
              data-testid="session-item"
            >
              <button className="session-open" onClick={() => void openSession(session.id)}>
                {session.pinned ? '📌 ' : ''}{session.title}
              </button>
              <button
                className="session-delete"
                title="删除会话"
                onClick={() => void removeSession(session.id)}
              >✕</button>
            </li>
          ))}
        </ul>
      </aside>

      <main className="chat">
        <header className="chat-head">
          <span data-testid="active-title">{activeSession?.title ?? '未选择会话'}</span>
          {activeSession && <span className="model">{activeSession.defaultModel}</span>}
        </header>

        <div className="messages" data-testid="messages">
          {messages.map((message) => <HistoryMessage key={message.id} message={message} />)}
          {steps.map((step, index) => 'id' in step
            ? <ToolCard key={`step-${index}`} tool={step} />
            : <StreamingText key={`step-${index}`} text={step.text} thinking={step.thinking} />)}
          {runningId && <div className="running-hint" data-testid="running-hint">运行中…</div>}
        </div>

        {approval && (
          <div className="approval" data-testid="approval-dialog">
            <div className="approval-body">
              <h3>工具审批{approval.notice ? `（${approval.notice}）` : ''}</h3>
              <p className="approval-tool">{approval.name}</p>
              <pre className="approval-args">{approval.args}</pre>
              <div className="approval-actions">
                <button data-testid="approval-allow" onClick={() => void decide('allow_once')}>允许一次</button>
                <button data-testid="approval-deny" className="danger" onClick={() => void decide('deny')}>拒绝</button>
              </div>
            </div>
          </div>
        )}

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
            disabled={!activeId || runningId.length > 0}
          />
          {runningId
            ? <button data-testid="cancel-run" onClick={() => void api.cancelRun(runningId).then(() => setError('')).catch((cause) => setError(String((cause as Error).message)))}>取消</button>
            : <button data-testid="send" onClick={() => void sendMessage()} disabled={!activeId || input.trim().length === 0}>发送</button>}
        </footer>
        {error && <div className="error-banner" data-testid="error-banner">{error}</div>}
      </main>
    </div>
  )
}

function HistoryMessage({ message }: { message: DesktopChatMessage }) {
  if (message.role === 'tool' && message.tool) return <ToolCard tool={message.tool} />
  const text = message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('')
  if (!text) return null
  return (
    <div className={`bubble ${message.role}`} data-testid={`message-${message.role}`}>
      <div className="bubble-text">{text}</div>
    </div>
  )
}

function StreamingText({ text, thinking }: { text: string; thinking: string }) {
  if (!text && !thinking) return null
  return (
    <div className="bubble assistant streaming" data-testid="streaming-text">
      {thinking && <div className="thinking">{thinking}</div>}
      <div className="bubble-text">{text}</div>
    </div>
  )
}

function ToolCard({ tool }: { tool: DesktopTool }) {
  return (
    <div className={`tool-card ${tool.state}`} data-testid="tool-card">
      <div className="tool-head">
        <span className="tool-name">{tool.name}</span>
        <span className="tool-state">{tool.state}</span>
        {tool.autoApproved && <span className="tool-badge">自动审批</span>}
        {tool.fullAccess && <span className="tool-badge">完全访问</span>}
      </div>
      <pre className="tool-args">{tool.args}</pre>
      {tool.output && <pre className="tool-output">{tool.output}</pre>}
      {tool.durationMs !== undefined && <span className="tool-duration">{tool.durationMs}ms</span>}
    </div>
  )
}
