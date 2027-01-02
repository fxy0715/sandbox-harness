import { useEffect, useRef, useState } from 'react'
import { appendStep, type Step } from '../../../chat/answer-steps.js'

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
import { ChatPanel } from './components/ChatPanel.js'
import { CreateWorkspaceDialog } from './components/CreateWorkspaceDialog.js'
import { Sidebar } from './components/Sidebar.js'

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Desktop chat state container: loads models/workspaces/sessions, keeps the
 * active transcript, streaming steps, approval prompt and approval mode, and
 * routes main-process chat events into those states. Layout lives in Sidebar
 * and ChatPanel; this component owns the state and the IPC calls.
 */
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
        setSessions((previous) =>
          previous.map((session) => (session.id === event.sessionId ? { ...session, title: event.title } : session)),
        )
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
  const selectedModel =
    activeSession?.defaultModel ?? draftModel ?? models.find((model) => model.isDefault)?.id ?? models[0]?.id ?? 'fake'
  const canAssist = selectedModel !== 'fake'
  const activeWorkspace = workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null
  const chooseWorkspace = (id: string) => {
    setSearching(false)
    setWorkspaceQuery('')
    selectWorkspace(id)
  }
  const modelOptions: DesktopModelOption[] =
    activeSession && !models.some((model) => model.id === activeSession.defaultModel)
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
      setSessions((previous) =>
        previous.flatMap((item) => {
          if (item.id !== id) return [item]
          switch (action.type) {
            case 'delete':
              return []
            case 'rename':
              return [{ ...item, title: action.title }]
            case 'pin':
            case 'unpin':
              return [{ ...item, pinned: action.type === 'pin' }]
            case 'archive':
            case 'restore':
              return [{ ...item, archived: action.type === 'archive' }]
          }
        }),
      )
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
        previous.map((session) =>
          session.id === updated.id ? { ...session, defaultModel: updated.defaultModel } : session,
        ),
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
    void window.desktop.decideApproval(approval.id, decision).catch((reason: unknown) => setError(formatError(reason)))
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
      <Sidebar
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        activeSessionId={activeSessionId}
        visibleSessions={visibleSessions}
        archiveCount={archiveCount}
        showArchive={showArchive}
        searching={searching}
        workspaceQuery={workspaceQuery}
        sending={sending}
        managing={managing}
        changingMode={changingMode}
        loadingSessions={loadingSessions}
        workspaceTrigger={workspaceTrigger}
        onStartChat={startChat}
        onChooseWorkspace={chooseWorkspace}
        onCreateWorkspace={() => setCreatingWorkspace(true)}
        onSearchingChange={setSearching}
        onWorkspaceQueryChange={setWorkspaceQuery}
        onShowArchiveChange={setShowArchive}
        onSelectSession={setActiveSessionId}
        onManageSession={manageSession}
        onUpdateWorkspaces={updateWorkspaces}
      />
      <ChatPanel
        error={error}
        workspacesLoaded={workspacesLoaded}
        activeWorkspace={activeWorkspace}
        activeWorkspaceId={activeWorkspaceId}
        activeSession={activeSession}
        activeSessionId={activeSessionId}
        messages={messages}
        sending={sending}
        managing={managing}
        changingMode={changingMode}
        loadingSessions={loadingSessions}
        steps={steps}
        approvalMode={approvalMode}
        approval={approval}
        showLatest={showLatest}
        input={input}
        canAssist={canAssist}
        selectedModel={selectedModel}
        modelOptions={modelOptions}
        transcript={transcript}
        composer={composer}
        onInputChange={setInput}
        onSend={() => {
          void sendMessage()
        }}
        onScrollToLatest={scrollToLatest}
        onFollowChange={(following) => {
          follow.current = following
          setShowLatest(!following)
        }}
        onCreateWorkspace={() => setCreatingWorkspace(true)}
        onChangeApprovalMode={(mode) => {
          void changeApprovalMode(mode)
        }}
        onChangeModel={(model) => {
          void changeModel(model)
        }}
        onDecide={decide}
      />
    </div>
  )
}
