import { useRef, useState } from 'react'
import type { DesktopWorkspace } from '../../../shared/ipc.js'
import { MenuIcon } from './icons.js'
import { WorkspaceDialog, type WorkspaceAction } from './WorkspaceDialog.js'

interface Props {
  workspace: DesktopWorkspace
  disabled: boolean
  onUpdate: (updated: DesktopWorkspace[]) => void
}

/** Per-workspace overflow menu (rename / edit directory / delete) opening the matching dialog. */
export function WorkspaceActions({ workspace, disabled, onUpdate }: Props) {
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [action, setAction] = useState<WorkspaceAction | null>(null)
  const id = 'actions-' + workspace.id

  const open = (next: WorkspaceAction) => {
    menu.current?.hidePopover()
    setAction(next)
  }

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="workspace-more"
        title="管理工作区"
        aria-label={`管理工作区 ${workspace.name}`}
        popoverTarget={id}
        disabled={disabled}
      >
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <div
        id={id}
        popover="auto"
        ref={menu}
        className="workspace-management"
        role="group"
        aria-label={`管理 ${workspace.name}`}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <button type="button" onClick={() => open('rename')} disabled={disabled}>
          <MenuIcon path="m4 16 12-12 4 4-12 12H4Zm10-10 4 4" />
          重命名
        </button>
        <button type="button" onClick={() => open('edit')} disabled={disabled}>
          <MenuIcon path="M3 6h5m4 0h9M3 18h9m4 0h5M8 4h4v4H8zm4 12h4v4h-4z" />
          编辑工作区
        </button>
        <hr />
        <button type="button" className="danger" onClick={() => open('delete')} disabled={disabled}>
          <MenuIcon path="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
          删除工作区
        </button>
      </div>
      {action && (
        <WorkspaceDialog
          workspace={workspace}
          action={action}
          onUpdate={onUpdate}
          onClose={() => {
            setAction(null)
            trigger.current?.focus()
          }}
        />
      )}
    </>
  )
}
