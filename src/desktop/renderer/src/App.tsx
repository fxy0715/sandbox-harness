import { useEffect, useRef, useState, type FormEvent } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

import type {
  DesktopApproval,
  DesktopTool,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopModelOption,
  DesktopWorkspace,
} from '../../shared/ipc.js'
import { ModelSelect } from './components/ModelSelect.js'

const toolLabels = {
  pending: '准备中', waiting: '等待审批', running: '执行中', denied: '已拒绝',
  failed: '失败', completed: '已完成', interrupted: '未收到结果',
}

function ToolCard({ tool }: { tool: DesktopTool }) {
  return (
    <details className="tool-card" data-state={tool.state}>
      <summary>
        <strong>{tool.name}</strong> · <span>{toolLabels[tool.state]}</span>
        {tool.durationMs !== undefined && tool.state !== 'denied' && ` · ${tool.durationMs} ms`}
        {tool.truncated && ' · 输出已截断'}
      </summary>
      <pre>{tool.args}</pre>
      {tool.output && <pre>{tool.output}</pre>}
    </details>
  )
}

function messageText(message: DesktopChatMessage): string {
  return message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('')
}

function messageThinking(message: DesktopChatMessage): string {
  return message.content
    .filter((part) => part.type === 'thinking')
    .map((part) => part.text)
    .join('')
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const SUGGESTIONS = ['介绍一下这个工作区', '帮我梳理项目结构', '接下来可以做什么？']

export function App() {
  const [appVersion, setAppVersion] = useState('')
  const [workspaces, setWorkspaces] = useState<DesktopWorkspace[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<DesktopChatSession[]>([])
  const [models, setModels] = useState<DesktopModelOption[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<DesktopChatMessage[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [streamText, setStreamText] = useState('')
  const [thinking, setThinking] = useState('')
  const [tools, setTools] = useState<DesktopTool[]>([])
  const [approval, setApproval] = useState<DesktopApproval | null>(null)
  const progressRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    progressRef.current?.scrollIntoView({ block: 'nearest' })
  }, [tools, approval])
  const [error, setError] = useState<string | null>(null)
  const [editingWorkspace, setEditingWorkspace] = useState(false)
  const [workspaceName, setWorkspaceName] = useState('')
  const [confirmDeleteWorkspace, setConfirmDeleteWorkspace] = useState(false)
  const activeSessionIdRef = useRef<string | null>(null)

  useEffect(() => {
    void window.desktop
      .getAppInfo()
      .then((info) => setAppVersion(info.version))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    const unsubscribe = window.desktop.onChatEvent((event: DesktopChatEvent) => {
      if (event.sessionId !== activeSessionIdRef.current) return

      if (event.type === 'text_delta') {
        setStreamText((previous) => previous + event.text)
      } else if (event.type === 'reasoning_delta') {
        setThinking((previous) => previous + event.text)
      } else if (event.type === 'tool_update') {
        setTools((previous) => [...previous.filter((tool) => tool.id !== event.tool.id), event.tool])
      } else if (event.type === 'approval') {
        setApproval(event.request)
      }
    })

    return unsubscribe
  }, [])

  useEffect(() => {
    void window.desktop
      .listModels()
      .then(setModels)
      .catch((reason: unknown) => setError(formatError(reason)))
  }, [])

  useEffect(() => {
    let cancelled = false

    void (async () => {
      try {
        const list = await window.desktop.listWorkspaces()
        if (cancelled) return
        setWorkspaces(list)
        const stored = localStorage.getItem('sandbox-harness:workspace')
        const selected = list.find((workspace) => workspace.id === stored) ?? list[0]
        setActiveWorkspaceId(selected?.id ?? null)
      } catch (reason) {
        if (!cancelled) setError(formatError(reason))
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!activeWorkspaceId) {
      setSessions([])
      setActiveSessionId(null)
      return
    }

    let cancelled = false
    setSessions([])
    setActiveSessionId(null)
    setMessages([])
    setError(null)

    void (async () => {
      try {
        let list = await window.desktop.listSessions(activeWorkspaceId)
        if (list.length === 0) {
          const created = await window.desktop.createSession({ workspaceId: activeWorkspaceId })
          list = [created]
        }
        if (cancelled) return
        setSessions(list)
        setActiveSessionId(list[0]?.id ?? null)
        localStorage.setItem('sandbox-harness:workspace', activeWorkspaceId)
      } catch (reason) {
        if (!cancelled) setError(formatError(reason))
      }
    })()

    return () => {
      cancelled = true
    }
  }, [activeWorkspaceId])

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
    if (!activeSessionId) return

    let cancelled = false
    setError(null)
    setMessages([])
    void window.desktop
      .listMessages(activeSessionId)
      .then((list) => {
        if (!cancelled) setMessages(list)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(formatError(reason))
      })

    return () => {
      cancelled = true
    }
  }, [activeSessionId])

  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? null
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null
  const modelOptions: DesktopModelOption[] = activeSession && !models.some((model) => model.id === activeSession.defaultModel)
    ? [{ id: activeSession.defaultModel, label: activeSession.defaultModel }, ...models]
    : models
  const visibleMessages = messages.filter((message) => {
    if (message.role === 'user' || message.tool) return true
    return message.role === 'assistant' && messageText(message).length > 0
  })

  const createNewSession = async (): Promise<void> => {
    if (sending || !activeWorkspaceId) return
    try {
      const session = await window.desktop.createSession({ workspaceId: activeWorkspaceId })
      setSessions((previous) => [session, ...previous])
      setActiveSessionId(session.id)
      setError(null)
    } catch (reason) {
      setError(formatError(reason))
    }
  }

  const selectWorkspace = (workspaceId: string): void => {
    if (sending || workspaceId === activeWorkspaceId) return
    setEditingWorkspace(false)
    setConfirmDeleteWorkspace(false)
    setActiveWorkspaceId(workspaceId)
  }

  const addWorkspace = async (): Promise<void> => {
    if (sending) return
    try {
      const directory = await window.desktop.pickWorkspaceDirectory()
      if (!directory) return
      const updated = await window.desktop.addWorkspace(directory)
      const added = updated.find((item) => !workspaces.some((previous) => previous.id === item.id)) ?? updated[0]
      setWorkspaces(updated)
      setError(null)
      if (added) setActiveWorkspaceId(added.id)
    } catch (reason) {
      setError(formatError(reason))
    }
  }

  const startRenameWorkspace = (): void => {
    if (!activeWorkspace) return
    setWorkspaceName(activeWorkspace.name)
    setEditingWorkspace(true)
    setConfirmDeleteWorkspace(false)
  }

  const submitRenameWorkspace = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (!activeWorkspace || !workspaceName.trim()) return
    try {
      const updated = await window.desktop.renameWorkspace(activeWorkspace.id, workspaceName)
      setWorkspaces(updated)
      setEditingWorkspace(false)
      setError(null)
    } catch (reason) {
      setError(formatError(reason))
    }
  }

  const deleteWorkspace = async (): Promise<void> => {
    if (!activeWorkspace) return
    try {
      const updated = await window.desktop.deleteWorkspace(activeWorkspace.id)
      setWorkspaces(updated)
      setConfirmDeleteWorkspace(false)
      setEditingWorkspace(false)
      setActiveWorkspaceId(updated[0]?.id ?? null)
      setError(null)
    } catch (reason) {
      setConfirmDeleteWorkspace(false)
      setError(formatError(reason))
    }
  }

  const changeModel = async (model: string): Promise<void> => {
    if (!activeSessionId || sending) return
    try {
      const updated = await window.desktop.setSessionModel(activeSessionId, model)
      setSessions((previous) =>
        previous.map((session) => (session.id === updated.id ? { ...session, ...updated } : session)),
      )
      setError(null)
    } catch (reason) {
      setError(formatError(reason))
    }
  }

  const decide = (decision: 'allow_once' | 'deny'): void => {
    if (!approval) return
    void window.desktop.decideApproval(approval.id, decision)
      .catch((reason: unknown) => setError(formatError(reason)))
  }

  const sendMessage = async (): Promise<void> => {
    const prompt = input.trim()
    if (!prompt || sending) return

    setSending(true)
    setError(null)
    setInput('')
    setStreamText('')
    setThinking('')
    setTools([])

    let sessionId = activeSessionId
    try {
      if (!sessionId) {
        const created = await window.desktop.createSession(
          activeWorkspaceId ? { workspaceId: activeWorkspaceId } : undefined,
        )
        sessionId = created.id
        setSessions((previous) => [created, ...previous])
        setActiveSessionId(created.id)
      }

      activeSessionIdRef.current = sessionId
      setMessages((previous) => [
        ...previous,
        {
          id: `pending-${Date.now()}`,
          sessionId: sessionId as string,
          runId: '',
          seq: Number.MAX_SAFE_INTEGER,
          role: 'user',
          content: [{ type: 'text', text: prompt }],
          createdAt: new Date().toISOString(),
        },
      ])

      const updated = await window.desktop.sendMessage(sessionId, prompt)
      setTools([])
      setMessages(updated)
      setSessions(await window.desktop.listSessions(activeWorkspaceId ?? undefined))
    } catch (reason) {
      setError(formatError(reason))
      if (sessionId) {
        try {
          setMessages(await window.desktop.listMessages(sessionId))
        } catch {
          // Keep the existing transcript when the refresh also fails.
        }
      }
    } finally {
      setApproval(null)
      setSending(false)
      setStreamText('')
      setThinking('')
      setTools([])
    }
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">S</span>
          <div>
            <strong>sandbox-harness</strong>
            <span className="brand-version">v{appVersion || '0.0.0'}</span>
          </div>
        </div>

        <section className="workspace-panel" aria-label="工作区管理">
          <div className="workspace-panel-head">
            <span className="workspace-label">工作区</span>
            {!editingWorkspace && (
              <div className="workspace-actions">
                <button type="button" onClick={() => void addWorkspace()} disabled={sending} title="添加工作区">
                  ＋ 添加
                </button>
                <button
                  type="button"
                  onClick={startRenameWorkspace}
                  disabled={sending || !activeWorkspace}
                  title="重命名工作区"
                >
                  改名
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteWorkspace(true)}
                  disabled={sending || !activeWorkspace || workspaces.length <= 1}
                  title={workspaces.length <= 1 ? '至少保留一个工作区' : '删除工作区'}
                >
                  删除
                </button>
              </div>
            )}
          </div>

          {editingWorkspace ? (
            <form className="workspace-rename" onSubmit={(event) => void submitRenameWorkspace(event)}>
              <input
                value={workspaceName}
                onChange={(event) => setWorkspaceName(event.target.value)}
                autoFocus
                maxLength={255}
                aria-label="工作区名称"
              />
              <button type="submit" disabled={!workspaceName.trim() || sending}>
                保存
              </button>
              <button type="button" onClick={() => setEditingWorkspace(false)} disabled={sending}>
                取消
              </button>
            </form>
          ) : (
            <select
              className="workspace-select"
              value={activeWorkspaceId ?? ''}
              onChange={(event) => selectWorkspace(event.target.value)}
              disabled={sending || workspaces.length === 0}
              aria-label="选择工作区"
            >
              {workspaces.map((workspace) => (
                <option key={workspace.id} value={workspace.id}>
                  {workspace.name}（{workspace.sessionCount}）
                </option>
              ))}
            </select>
          )}

          <p className="workspace-path" title={activeWorkspace?.rootPath}>
            {activeWorkspace?.rootPath ?? '未选择工作区'}
          </p>

          {confirmDeleteWorkspace && activeWorkspace && (
            <div className="workspace-confirm" role="alertdialog" aria-label="删除工作区确认">
              <p>删除工作区“{activeWorkspace.name}”及其会话记录？本地文件不会被删除。</p>
              <div>
                <button type="button" className="danger" onClick={() => void deleteWorkspace()} disabled={sending}>
                  确认删除
                </button>
                <button type="button" onClick={() => setConfirmDeleteWorkspace(false)} disabled={sending}>
                  取消
                </button>
              </div>
            </div>
          )}
        </section>

        <button
          className="new-chat"
          type="button"
          onClick={() => void createNewSession()}
          disabled={sending || !activeWorkspaceId}
        >
          ＋ 新对话
        </button>

        <div className="session-heading">会话</div>
        <nav className="session-list" aria-label="会话列表">
          {sessions.map((session) => (
            <button
              key={session.id}
              type="button"
              className={`session-item${session.id === activeSessionId ? ' active' : ''}`}
              onClick={() => setActiveSessionId(session.id)}
              disabled={sending}
            >
              <span className="session-title">{session.title}</span>
              <span className="session-meta">{session.defaultModel}</span>
            </button>
          ))}
        </nav>

        <p className="sidebar-foot">工作区、会话与消息保存在本地 MySQL</p>
      </aside>

      <main className="chat-panel">
        <header className="chat-header">
          <div>
            <p className="eyebrow">SANDBOX HARNESS</p>
            <h1>{activeSession?.title ?? '新对话'}</h1>
          </div>
          {activeWorkspace && (
            <span className="header-workspace">
              <span className="header-workspace-dot" aria-hidden="true" />
              {activeWorkspace.name}
            </span>
          )}
        </header>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <section className="messages" aria-live="polite">
          {visibleMessages.length === 0 && !sending ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                S
              </div>
              <h2>今天想做点什么？</h2>
              <p>消息会自动保存到本地 MySQL；当前为只读工具模式。</p>
              <div className="suggestion-chips">
                {SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className="suggestion-chip"
                    onClick={() => setInput(suggestion)}
                    disabled={sending || !activeWorkspaceId}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            visibleMessages.map((message) => {
              if (message.tool) return (
                <div className="message tool-history" key={message.id}><ToolCard tool={message.tool} /></div>
              )
              const text = messageText(message)
              const thought = messageThinking(message)
              const isUser = message.role === 'user'
              return (
                <article key={message.id} className={`message ${message.role}`}>
                  {!isUser && (
                    <span className="avatar assistant-avatar" aria-hidden="true">
                      S
                    </span>
                  )}
                  <div className="message-content">
                    {thought && (
                      <details className="thinking">
                        <summary>思考过程</summary>
                        <pre>{thought}</pre>
                      </details>
                    )}
                    {text &&
                      (isUser ? (
                        <div className="bubble">{text}</div>
                      ) : (
                        <div className="bubble markdown">
                          <Markdown remarkPlugins={[remarkGfm]}>{text}</Markdown>
                        </div>
                      ))}
                  </div>
                  {isUser && (
                    <span className="avatar user-avatar" aria-hidden="true">
                      你
                    </span>
                  )}
                </article>
              )
            })
          )}

          {sending && (
            <article className="message assistant">
              <span className="avatar assistant-avatar" aria-hidden="true">
                S
              </span>
              <div className="message-content">
                {thinking && (
                  <details className="thinking" open>
                    <summary>思考过程</summary>
                    <pre>{thinking}</pre>
                  </details>
                )}
                {tools.map((tool) => <ToolCard key={tool.id} tool={tool} />)}
                <div ref={progressRef} />
                {streamText ? (
                  <div className="bubble markdown">
                    <Markdown remarkPlugins={[remarkGfm]}>{streamText}</Markdown>
                  </div>
                ) : (
                  !approval && <div className="bubble muted">
                    {tools.at(-1)?.state === 'running' ? '正在执行工具…' : '正在思考…'}
                  </div>
                )}
              </div>
            </article>
          )}
        </section>

        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault()
            void sendMessage()
          }}
        >
          {approval && (
            <section className="approval-panel" aria-label="工具审批" role="region">
              <strong>请求执行 {approval.name}</strong>
              <div>工作区 · {approval.workspace}</div>
              {approval.name === 'run_shell' && <b>此命令以当前用户权限运行，可能影响工作区外的文件或访问网络。</b>}
              <pre dir="ltr">{approval.args}</pre>
              <footer>
                <span>5 分钟未处理将自动拒绝</span>
                <button type="button" onClick={() => decide('deny')}>拒绝</button>
                <button type="button" onClick={() => decide('allow_once')}>允许一次</button>
              </footer>
            </section>
          )}
          <div className="composer-box" hidden={!!approval}>
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault()
                  void sendMessage()
                }
              }}
              placeholder="输入消息，Enter 发送，Shift+Enter 换行"
              rows={2}
              disabled={sending}
            />
            <div className="composer-toolbar">
              <ModelSelect
                options={modelOptions}
                value={activeSession?.defaultModel ?? 'fake'}
                disabled={sending || !activeSession}
                onChange={(model) => void changeModel(model)}
              />
              <button
                className="send-button"
                type="submit"
                disabled={sending || input.trim().length === 0}
                aria-label="发送消息"
                title="发送消息"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 19V5" />
                  <path d="m5 12 7-7 7 7" />
                </svg>
              </button>
            </div>
          </div>
        </form>
      </main>
    </div>
  )
}
