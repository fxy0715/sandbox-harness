import { useEffect, useRef, useState } from 'react'
import { appendStep, type Step } from '../../../chat/answer-steps.js'
import { Answer, Transcript } from './components/Answer.js'

import type {
  ApprovalMode,
  DesktopApproval,
  DesktopChatEvent,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopModelOption,
  DesktopWorkspace,
  SessionAction,
} from '../../shared/ipc.js'
import { ApprovalSelect } from './components/ApprovalSelect.js'
import { CreateWorkspaceDialog, SessionActions, WorkspaceActions } from './components/WorkspaceActions.js'
import { ModelSelect } from './components/ModelSelect.js'

function WorkspaceIcon({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  )
}

const folder = 'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM3 10h18'

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

const SUGGESTIONS = ['介绍一下这个工作区', '帮我梳理项目结构', '接下来可以做什么？']

export function App() {
  const [workspacesLoaded, setWorkspacesLoaded] = useState(false)
  const [workspaces, setWorkspaces] = useState<DesktopWorkspace[]>([])
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null)
  const [sessions, setSessions] = useState<DesktopChatSession[]>([])
  const [showArchive, setShowArchive] = useState(false)
  const [managing, setManaging] = useState(false)
  const [models, setModels] = useState<DesktopModelOption[]>([])
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null)
  const [messages, setMessages] = useState<DesktopChatMessage[]>([])
  const [draftModel, setDraftModel] = useState<string | null>(null)
  const [loadingSessions, setLoadingSessions] = useState(true)
  const composer = useRef<HTMLTextAreaElement>(null)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [steps, setSteps] = useState<Step[]>([])
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('ask')
  const [changingMode, setChangingMode] = useState(false)
  const [approval, setApproval] = useState<DesktopApproval | null>(null)
  const transcript = useRef<HTMLElement>(null)
  const follow = useRef(true)
  const [showLatest, setShowLatest] = useState(false)

  const scrollToLatest = () => {
    const panel = transcript.current
    if (panel) panel.scrollTop = panel.scrollHeight
    follow.current = true
    setShowLatest(false)
  }

  useEffect(() => {
    if (follow.current) scrollToLatest()
  }, [messages, steps, approval, sending])

  const [error, setError] = useState<string | null>(null)
  const [creatingWorkspace, setCreatingWorkspace] = useState(false)
  const [searching, setSearching] = useState(false)
  const [workspaceQuery, setWorkspaceQuery] = useState('')
  const workspaceTrigger = useRef<HTMLButtonElement>(null)

  const activeSessionIdRef = useRef<string | null>(null)

  useEffect(() => {
    const unsubscribe = window.desktop.onChatEvent((event: DesktopChatEvent) => {
      if (event.sessionId !== activeSessionIdRef.current) return

      if (event.type === 'session_title') {
        setSessions((previous) => previous.map((session) =>
          session.id === event.sessionId ? { ...session, title: event.title } : session,
        ))
      } else if (event.type === 'text_delta' || event.type === 'reasoning_delta' || event.type === 'tool_update') {
        setSteps((previous) => appendStep(previous, event))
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
        setWorkspacesLoaded(true)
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
    setShowArchive(false)
    setLoadingSessions(true)
    setMessages([])
    setApprovalMode('ask')
    setDraftModel(null)
    if (!activeWorkspaceId) {
      setSessions([])
      setActiveSessionId(null)
      return
    }

    let cancelled = false
    setSessions([])
    setActiveSessionId(null)
    setError(null)

    void (async () => {
      try {
        const list = await window.desktop.listSessions(activeWorkspaceId)
        if (cancelled) return
        setSessions(list)
        setActiveSessionId(list.find((item) => !item.archived)?.id ?? null)
        setLoadingSessions(false)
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
    follow.current = true
    setShowLatest(false)
    // The first send already owns the optimistic transcript and approval mode.
    if (activeSessionId && activeSessionIdRef.current === activeSessionId) return
    setApprovalMode('ask')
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
  const selectedModel = activeSession?.defaultModel ?? draftModel ?? models.find((model) => model.isDefault)?.id ?? models[0]?.id ?? 'fake'
  const canAssist = selectedModel !== 'fake'
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null
  const query = workspaceQuery.trim().toLowerCase()
  const matches = workspaces.filter(({ name, rootPath }) =>
    name.toLowerCase().includes(query) || rootPath.toLowerCase().includes(query),
  )
  const chooseWorkspace = (id: string) => {
    setSearching(false)
    setWorkspaceQuery('')
    selectWorkspace(id)
  }
  const modelOptions: DesktopModelOption[] = activeSession && !models.some((model) => model.id === activeSession.defaultModel)
    ? [{ id: activeSession.defaultModel, label: activeSession.defaultModel }, ...models]
    : models
  const startChat = (): void => {
    if (sending || changingMode || loadingSessions) return
    if (activeSessionId) {
      setActiveSessionId(null)
      setDraftModel(null)
      setMessages([])
      setInput('')
      setError(null)
    }
    setShowArchive(false)
    composer.current?.focus()
  }

  const visibleSessions = sessions.filter((session) => session.archived === showArchive)
  if (!showArchive) visibleSessions.sort((a, b) => Number(b.pinned) - Number(a.pinned))
  const archiveCount = sessions.filter((session) => session.archived).length

  const manageSession = async (id: string, action: SessionAction): Promise<boolean> => {
    if (sending || managing || changingMode) return false
    setManaging(true)
    setError(null)
    try {
      await window.desktop.manageSession(id, action)
      setSessions((previous) => previous.flatMap((item) => {
        if (item.id !== id) return [item]
        switch (action.type) {
          case 'delete': return []
          case 'rename': return [{ ...item, title: action.title }]
          case 'pin':
          case 'unpin': return [{ ...item, pinned: action.type === 'pin' }]
          case 'archive':
          case 'restore': return [{ ...item, archived: action.type === 'archive' }]
        }
      }))
      if (action.type === 'archive' || action.type === 'delete') {
        if (activeSessionId === id) startChat()
        if (showArchive && archiveCount === 1) setShowArchive(false)
      }
      if (action.type === 'restore') setShowArchive(false)
      return true
    } catch (reason) {
      setError(formatError(reason))
      return false
    } finally {
      setManaging(false)
    }
  }

  const selectWorkspace = (workspaceId: string): void => {
    if (sending || workspaceId === activeWorkspaceId) return
    setActiveWorkspaceId(workspaceId)
  }

  const updateWorkspaces = (updated: DesktopWorkspace[]): void => {
    setWorkspaces(updated)
    setError(null)
    setWorkspaceQuery('')
    setSearching(false)
    const current = updated.find((workspace) => workspace.id === activeWorkspaceId)
    if (!current) {
      setInput('')
      if (!updated.length) localStorage.removeItem('sandbox-harness:workspace')
      setActiveWorkspaceId(updated[0]?.id ?? null)
    } else if (current.rootPath !== activeWorkspace?.rootPath) {
      setApprovalMode('ask')
      setSessions((previous) => previous.map((session) => ({ ...session, workspaceRoot: current.rootPath })))
    }
  }

  const changeModel = async (model: string): Promise<void> => {
    if (sending) return
    if (!activeSessionId) {
      if (approvalMode === 'full') await changeApprovalMode('ask')
      setDraftModel(model)
      setApprovalMode('ask')
      return
    }
    try {
      setApprovalMode('ask')
      const updated = await window.desktop.setSessionModel(activeSessionId, model)
      setSessions((previous) =>
        previous.map((session) => (session.id === updated.id ? { ...session, defaultModel: updated.defaultModel } : session)),
      )
      setError(null)
    } catch (reason) {
      setError(formatError(reason))
    }
  }

  const changeApprovalMode = async (mode: ApprovalMode): Promise<void> => {
    if (!activeWorkspaceId || changingMode || sending) return
    setChangingMode(true)
    try {
      const accepted = await window.desktop.setApprovalMode(activeSessionId, mode, activeWorkspaceId)
      if (accepted && activeSessionIdRef.current === activeSessionId) setApprovalMode(mode)
    } catch (reason) {
      setError(formatError(reason))
    } finally {
      setChangingMode(false)
    }
  }

  const decide = (decision: 'allow_once' | 'deny'): void => {
    if (!approval) return
    void window.desktop.decideApproval(approval.id, decision)
      .catch((reason: unknown) => setError(formatError(reason)))
  }

  const sendMessage = async (): Promise<void> => {
    const prompt = input.trim()
    if (!prompt || managing || sending || changingMode || loadingSessions || !activeWorkspaceId) return

    setSending(true)
    setError(null)
    follow.current = true
    setSteps([])

    let sessionId = activeSessionId
    try {
      if (!sessionId) {
        const created = await window.desktop.createSession({
          workspaceId: activeWorkspaceId,
          ...(draftModel ? { model: draftModel } : {}),
          fullAccess: approvalMode === 'full',
        })
        sessionId = created.id
        setSessions((previous) => [created, ...previous])
        setActiveSessionId(created.id)
      }

      setInput('')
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

      const updated = await window.desktop.sendMessage(sessionId, prompt, approvalMode)
      const refreshed = await window.desktop.listSessions(activeWorkspaceId ?? undefined)
      setMessages(updated)
      setSessions(refreshed)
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
      setSteps([])
    }
  }

  return (
    <div className="app-shell">
      {creatingWorkspace && (
        <CreateWorkspaceDialog
          onClose={() => setCreatingWorkspace(false)}
          onCreated={(updated) => {
            const created = updated.find((item) => !workspaces.some((previous) => previous.id === item.id))
            setWorkspaces(updated)
            setError(null)
            setCreatingWorkspace(false)
            if (created) chooseWorkspace(created.id)
          }}
        />
      )}
      <aside className="sidebar">
        <button
          className="new-chat"
          type="button"
          onClick={startChat}
          disabled={sending || managing || changingMode || loadingSessions}
        >
          <WorkspaceIcon path="M12 5v14M5 12h14" /> 新聊天
        </button>

        <section
          className="workspace-panel"
          aria-label="工作区管理"
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
            setSearching(false)
            setWorkspaceQuery('')
            workspaceTrigger.current?.focus()
          }}
        >
          <div className="workspace-heading">
            {searching ? (
              <input autoFocus aria-label="搜索工作区" placeholder="搜索名称或路径"
                value={workspaceQuery} onChange={(event) => setWorkspaceQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches[0]) {
                    chooseWorkspace(matches[0].id)
                  }
                }}
              />
            ) : <span>工作区</span>}
            <button title={searching ? '关闭搜索' : '搜索工作区'} disabled={sending || managing}
              onClick={() => {
                setSearching(!searching)
                setWorkspaceQuery('')
              }}>
              <WorkspaceIcon path={searching ? 'M6 6l12 12M18 6 6 18' : 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6'} />
            </button>
            <button title="新建工作区" aria-label="新建工作区" disabled={sending || managing}
              onClick={() => setCreatingWorkspace(true)}>
              <WorkspaceIcon path="M12 5v14M5 12h14" />
            </button>
          </div>
          <nav className="workspace-options" aria-label="工作区列表"
            onScroll={(event) => event.currentTarget.querySelector<HTMLElement>(':popover-open')?.hidePopover()}>
            {matches.map((item) => (
              <div key={item.id} className="workspace-row">
                <button className="workspace-entry" title={item.rootPath}
                  ref={item.id === activeWorkspaceId ? workspaceTrigger : null}
                  aria-current={item.id === activeWorkspaceId}
                  disabled={sending || managing}
                  onClick={() => chooseWorkspace(item.id)}>
                  <WorkspaceIcon path={folder} />
                  <span>{item.name}</span>
                </button>
                <WorkspaceActions workspace={item} disabled={sending || managing}
                  onUpdate={updateWorkspaces} />
              </div>
            ))}
            {!matches.length && <p>{query ? '没有匹配的工作区' : '暂无工作区'}</p>}
          </nav>
        </section>

        <div className="session-heading">
          {showArchive ? '已归档' : '对话'} <span>{visibleSessions.length}</span>
          {archiveCount > 0 && <button type="button" disabled={sending || managing}
            onClick={() => setShowArchive(!showArchive)}>
            {showArchive ? '返回对话' : `已归档 (${archiveCount})`}
          </button>}
        </div>
        <nav className="session-list" aria-label={showArchive ? '已归档对话' : '对话列表'}>
          {visibleSessions.map((session) => (
            <div key={session.id} className={`session-row${session.id === activeSessionId ? ' active' : ''}`}>
              <button type="button" title={session.title} className="session-item"
                onClick={() => setActiveSessionId(session.id)} disabled={sending || managing}>
                {session.pinned && !showArchive && <span className="pin" aria-label="已置顶">
                  <WorkspaceIcon path="M9 3h10l-2 2v6l3 4H6l3-4V5ZM13 15v6" />
                </span>}
                <span className="session-title">{session.title}</span>
              </button>
              <SessionActions session={session} disabled={sending || managing || changingMode}
                onAction={(action) => manageSession(session.id, action)} />
            </div>
          ))}
        </nav>

        <p className="sidebar-foot">工作区、会话与消息保存在本地 MySQL</p>
      </aside>

      {!activeWorkspace ? (
        <main className="chat-panel">
          {error ? <div className="error-banner" role="alert">{error}</div> : workspacesLoaded ? (
            <section className="empty-state workspace-empty">
              <div className="empty-icon">
                <WorkspaceIcon path="M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM3 10h18" />
              </div>
              <h2>添加工作区，开始聊天</h2>
              <p>选择电脑上的一个文件夹，作为新对话的工作目录。</p>
              <button type="button" onClick={() => setCreatingWorkspace(true)}>
                <WorkspaceIcon path="M12 5v14M5 12h14" />添加工作区
              </button>
            </section>
          ) : <p className="empty-state" role="status">正在加载工作区…</p>}
        </main>
      ) : (
      <main className="chat-panel">
        <header className="chat-header">
          <div>
            <p className="eyebrow">SANDBOX HARNESS</p>
            <h1 title={activeSession?.title}>{activeSession?.title ?? '新聊天'}</h1>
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

        <section className="messages" ref={transcript} aria-label="对话内容"
          onScroll={(event) => {
            const panel = event.currentTarget
            follow.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 48
            setShowLatest(!follow.current)
          }}
        >
          {messages.length === 0 && !sending ? (
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">
                S
              </div>
              <h2>今天想做点什么？</h2>
              <p>可以直接提问，也可以让我查看工作区。{approvalMode === 'full' ? '当前对话可直接修改文件和执行命令。' : approvalMode === 'assist' ? '低风险操作将自动审批，其他操作由你确认。' : '修改文件或执行命令前会请你确认。'}</p>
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
            <Transcript messages={messages} />
          )}
          {sending && <Answer live steps={steps} />}
        </section>

        {showLatest && (
          <div className="latest-anchor">
            <button type="button" title="回到最新消息" aria-label="回到最新消息" onClick={scrollToLatest}>
              <WorkspaceIcon path="M12 4v16m-7-7 7 7 7-7" />
            </button>
          </div>
        )}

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
              {approval.notice && <div className="review-notice">{approval.notice}</div>}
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
              ref={composer}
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
              disabled={sending || managing}
            />
            <div className="composer-toolbar">
              <ApprovalSelect
                key={activeSessionId}
                value={approvalMode}
                canAssist={canAssist}
                disabled={sending || managing || changingMode || loadingSessions}
                onChange={(mode) => void changeApprovalMode(mode)}
              />
              <ModelSelect
                options={modelOptions}
                value={selectedModel}
                disabled={sending || managing || changingMode || loadingSessions}
                onChange={(model) => void changeModel(model)}
              />
              <button
                className="send-button"
                type="submit"
                disabled={sending || managing || changingMode || loadingSessions || input.trim().length === 0}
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
      )}
    </div>
  )
}
