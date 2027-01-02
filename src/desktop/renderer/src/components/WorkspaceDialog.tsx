import { useState, type FormEvent } from 'react'
import type { DesktopWorkspace } from '../../../shared/ipc.js'
import { FOLDER_PATH, MenuIcon } from './icons.js'
import { useModalDialog } from './useModalDialog.js'
import { folderDisplayName } from './workspace-path.js'

export type WorkspaceAction = 'rename' | 'edit' | 'delete'

const labels: Record<WorkspaceAction, string> = {
  rename: '重命名',
  edit: '编辑工作区',
  delete: '删除工作区',
}

interface Props {
  workspace: DesktopWorkspace
  action: WorkspaceAction
  onUpdate: (updated: DesktopWorkspace[]) => void
  onClose: () => void
}

/** Rename / edit-directory / delete confirmation dialog for an existing workspace. */
export function WorkspaceDialog({ workspace, action, onUpdate, onClose }: Props) {
  const dialog = useModalDialog()
  const [name, setName] = useState(workspace.name)
  const [path, setPath] = useState(workspace.rootPath)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const deleting = action === 'delete'
  const moved = path !== workspace.rootPath
  const folderLabel = folderDisplayName(path)
  const pick = async () => {
    setError('')
    try {
      const selected = await window.desktop.pickWorkspaceDirectory()
      if (selected) setPath(selected)
    } catch (reason) {
      setError(String(reason))
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || (!deleting && !name.trim())) return
    setBusy(true)
    setError('')
    try {
      const api = window.desktop
      const updated = deleting
        ? await api.deleteWorkspace(workspace.id)
        : moved
          ? await api.editWorkspace(workspace.id, name.trim(), path)
          : await api.renameWorkspace(workspace.id, name.trim())
      onClose()
      onUpdate(updated)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message.replace(/^.*Error: /, '') : String(reason))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-label={labels[action]}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        <h2>{labels[action]}</h2>
        {deleting ? (
          <p>确定删除「{workspace.name}」及其全部对话记录？此操作无法撤销，本地文件不会被删除。</p>
        ) : (
          <label>
            工作区名称
            <input value={name} maxLength={255} disabled={busy} onChange={(event) => setName(event.target.value)} />
          </label>
        )}
        {action === 'edit' && (
          <>
            <div className="directory-heading">工作目录</div>
            <div className="directory-list">
              <div className="directory-path" title={path} aria-label={path}>
                <MenuIcon path={FOLDER_PATH} />
                <span>{folderLabel}</span>
              </div>
              <button
                className="directory-add"
                type="button"
                disabled={busy}
                title="选择新文件夹，保存后替换当前目录"
                onClick={() => void pick()}
              >
                <MenuIcon path="M12 5v14M5 12h14" />
                添加文件夹
              </button>
            </div>
            {moved && (
              <p className="directory-warning">
                保存后将替换当前目录，已有对话改用新目录，审批模式重置。本地文件不会移动。
              </p>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={onClose} disabled={busy}>
            取消
          </button>
          <button
            type="submit"
            className={deleting ? 'danger' : 'primary'}
            disabled={busy || (!deleting && (!name.trim() || (!moved && name.trim() === workspace.name)))}
          >
            {deleting ? '确认删除' : '保存'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
