import { useState, type FormEvent } from 'react'
import type { DesktopWorkspace } from '../../../shared/ipc.js'
import { FOLDER_PATH, MenuIcon } from './icons.js'
import { useModalDialog } from './useModalDialog.js'
import { folderDisplayName } from './workspace-path.js'

/* Folder picker dialog shown before a workspace exists. */

interface Props {
  onCreated: (updated: DesktopWorkspace[]) => void
  onClose: () => void
}

/** Modal for adding a workspace: picks a folder, lets the user name it, then calls addWorkspace. */
export function CreateWorkspaceDialog({ onCreated, onClose }: Props) {
  const dialog = useModalDialog()
  const [name, setName] = useState<string | null>(null)
  const [path, setPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const folder = folderDisplayName(path)
  const displayName = name ?? folder.slice(0, 255)

  const pick = async () => {
    try {
      const selected = await window.desktop.pickWorkspaceDirectory()
      if (selected) {
        if (!name?.trim()) setName(null)
        setPath(selected)
        setError('')
      }
    } catch (reason) {
      setError(String(reason))
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!path || !displayName.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      onCreated(await window.desktop.addWorkspace(path, displayName.trim()))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message.replace(/^.*Error: /, '') : String(reason))
      setBusy(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      className="create-workspace"
      aria-labelledby="create-workspace-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        <header>
          <h2 id="create-workspace-title">新建工作区</h2>
          <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}>
            <MenuIcon path="M5 5l14 14M19 5 5 19" />
          </button>
        </header>
        <label htmlFor="workspace-name">工作区名称</label>
        <div className="workspace-name-field">
          <span>
            <MenuIcon path={FOLDER_PATH} />
          </span>
          <input
            id="workspace-name"
            maxLength={255}
            disabled={busy}
            value={displayName}
            placeholder="输入名称或使用文件夹名称"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div id="folder-caption">源文件夹</div>
        <div className="workspace-source" role="group" aria-labelledby="folder-caption">
          {path ? (
            <div className="workspace-source-name" title={path}>
              <MenuIcon path={FOLDER_PATH} />
              <span>{folder}</span>
            </div>
          ) : (
            <span>在此电脑上添加文件夹</span>
          )}
          <button type="button" disabled={busy} onClick={() => void pick()}>
            <MenuIcon path="M13 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6l2 3h8a2 2 0 0 1 2 2v3M2 10h20m-4 4v8m-8-4h8" />
            {path ? '更换文件夹' : '添加'}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="submit" disabled={busy || !path || !displayName.trim()}>
            {busy ? '正在创建…' : '创建工作区'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
