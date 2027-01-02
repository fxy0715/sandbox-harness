import type { DesktopChatSession, DesktopWorkspace } from '../api.js'

interface Props {
  workspaces: DesktopWorkspace[]
  workspaceId: string
  sessions: DesktopChatSession[]
  activeId: string
  onWorkspaceChange: (id: string) => void
  onCreateSession: () => void
  onOpenSession: (id: string) => void
  onRemoveSession: (id: string) => void
}

/** Web sidebar: workspace selector, new-session button and session list with delete actions. */
export function Sidebar(props: Props) {
  const { workspaces, workspaceId, sessions, activeId } = props

  return (
    <aside className="sidebar" data-testid="sidebar">
      <div className="sidebar-head">
        <select
          data-testid="workspace-select"
          value={workspaceId}
          onChange={(event) => props.onWorkspaceChange(event.target.value)}
        >
          {workspaces.map((workspace) => (
            <option key={workspace.id} value={workspace.id}>
              {workspace.name}
            </option>
          ))}
        </select>
        <button data-testid="new-session" onClick={props.onCreateSession} disabled={!workspaceId}>
          新建会话
        </button>
      </div>
      <ul className="session-list" data-testid="session-list">
        {sessions.map((session) => (
          <li key={session.id} className={session.id === activeId ? 'active' : ''} data-testid="session-item">
            <button className="session-open" onClick={() => props.onOpenSession(session.id)}>
              {session.pinned ? '📌 ' : ''}
              {session.title}
            </button>
            <button className="session-delete" title="删除会话" onClick={() => props.onRemoveSession(session.id)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </aside>
  )
}
