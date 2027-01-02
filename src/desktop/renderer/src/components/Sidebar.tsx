import type { RefObject } from 'react'

import type { DesktopChatSession, DesktopWorkspace, SessionAction } from '../../../shared/ipc.js'
import { FOLDER_PATH, WorkspaceIcon } from './icons.js'
import { SessionActions } from './SessionActions.js'
import { WorkspaceActions } from './WorkspaceActions.js'

export interface SidebarProps {
  workspaces: DesktopWorkspace[]
  activeWorkspaceId: string | null
  activeSessionId: string | null
  visibleSessions: DesktopChatSession[]
  archiveCount: number
  showArchive: boolean
  searching: boolean
  workspaceQuery: string
  sending: boolean
  managing: boolean
  changingMode: boolean
  loadingSessions: boolean
  workspaceTrigger: RefObject<HTMLButtonElement | null>
  onStartChat: () => void
  onChooseWorkspace: (id: string) => void
  onCreateWorkspace: () => void
  onSearchingChange: (value: boolean) => void
  onWorkspaceQueryChange: (value: string) => void
  onShowArchiveChange: (value: boolean) => void
  onSelectSession: (id: string) => void
  onManageSession: (id: string, action: SessionAction) => Promise<boolean>
  onUpdateWorkspaces: (updated: DesktopWorkspace[]) => void
}

/** Left rail: new-chat button, workspace list with search/actions, and session list with archive toggle. */
export function Sidebar(props: SidebarProps) {
  const {
    workspaces,
    activeWorkspaceId,
    activeSessionId,
    visibleSessions,
    archiveCount,
    showArchive,
    searching,
    workspaceQuery,
    sending,
    managing,
    changingMode,
    loadingSessions,
    workspaceTrigger,
  } = props
  const query = workspaceQuery.trim().toLowerCase()
  const matches = workspaces.filter(
    ({ name, rootPath }) => name.toLowerCase().includes(query) || rootPath.toLowerCase().includes(query),
  )

  return (
    <aside className="sidebar">
      <button
        className="new-chat"
        type="button"
        onClick={props.onStartChat}
        disabled={sending || managing || changingMode || loadingSessions}
      >
        <WorkspaceIcon path="M12 5v14M5 12h14" /> 新聊天
      </button>

      <section
        className="workspace-panel"
        aria-label="工作区管理"
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
          props.onSearchingChange(false)
          props.onWorkspaceQueryChange('')
          workspaceTrigger.current?.focus()
        }}
      >
        <div className="workspace-heading">
          {searching ? (
            <input
              autoFocus
              aria-label="搜索工作区"
              placeholder="搜索名称或路径"
              value={workspaceQuery}
              onChange={(event) => props.onWorkspaceQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches[0]) {
                  props.onChooseWorkspace(matches[0].id)
                }
              }}
            />
          ) : (
            <span>工作区</span>
          )}
          <button
            title={searching ? '关闭搜索' : '搜索工作区'}
            disabled={sending || managing}
            onClick={() => {
              props.onSearchingChange(!searching)
              props.onWorkspaceQueryChange('')
            }}
          >
            <WorkspaceIcon
              path={searching ? 'M6 6l12 12M18 6 6 18' : 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6'}
            />
          </button>
          <button
            title="新建工作区"
            aria-label="新建工作区"
            disabled={sending || managing}
            onClick={props.onCreateWorkspace}
          >
            <WorkspaceIcon path="M12 5v14M5 12h14" />
          </button>
        </div>
        <nav
          className="workspace-options"
          aria-label="工作区列表"
          onScroll={(event) => event.currentTarget.querySelector<HTMLElement>(':popover-open')?.hidePopover()}
        >
          {matches.map((item) => (
            <div key={item.id} className="workspace-row">
              <button
                className="workspace-entry"
                title={item.rootPath}
                ref={item.id === activeWorkspaceId ? workspaceTrigger : null}
                aria-current={item.id === activeWorkspaceId}
                disabled={sending || managing}
                onClick={() => props.onChooseWorkspace(item.id)}
              >
                <WorkspaceIcon path={FOLDER_PATH} />
                <span>{item.name}</span>
              </button>
              <WorkspaceActions workspace={item} disabled={sending || managing} onUpdate={props.onUpdateWorkspaces} />
            </div>
          ))}
          {!matches.length && <p>{query ? '没有匹配的工作区' : '暂无工作区'}</p>}
        </nav>
      </section>

      <div className="session-heading">
        {showArchive ? '已归档' : '对话'} <span>{visibleSessions.length}</span>
        {archiveCount > 0 && (
          <button type="button" disabled={sending || managing} onClick={() => props.onShowArchiveChange(!showArchive)}>
            {showArchive ? '返回对话' : `已归档 (${archiveCount})`}
          </button>
        )}
      </div>
      <nav className="session-list" aria-label={showArchive ? '已归档对话' : '对话列表'}>
        {visibleSessions.map((session) => (
          <div key={session.id} className={`session-row${session.id === activeSessionId ? ' active' : ''}`}>
            <button
              type="button"
              title={session.title}
              className="session-item"
              onClick={() => props.onSelectSession(session.id)}
              disabled={sending || managing}
            >
              {session.pinned && !showArchive && (
                <span className="pin" aria-label="已置顶">
                  <WorkspaceIcon path="M9 3h10l-2 2v6l3 4H6l3-4V5ZM13 15v6" />
                </span>
              )}
              <span className="session-title">{session.title}</span>
            </button>
            <SessionActions
              session={session}
              disabled={sending || managing || changingMode}
              onAction={(action) => props.onManageSession(session.id, action)}
            />
          </div>
        ))}
      </nav>

      <p className="sidebar-foot">工作区、会话与消息保存在本地 MySQL</p>
    </aside>
  )
}
