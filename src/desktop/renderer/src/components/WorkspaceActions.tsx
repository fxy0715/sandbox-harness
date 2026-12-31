import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { DesktopChatSession, DesktopWorkspace, SessionAction } from '../../../shared/ipc.js'

const folderIcon = 'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM3 10h18'

type Action = 'rename' | 'edit' | 'delete'
const labels = { rename: '重命名', edit: '编辑工作区', delete: '删除工作区' }

interface Props {
  workspace: DesktopWorkspace
  disabled: boolean
  onUpdate: (updated: DesktopWorkspace[]) => void
}

export function WorkspaceActions({ workspace, disabled, onUpdate }: Props) {
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [action, setAction] = useState<Action | null>(null)
  const id = 'actions-' + workspace.id

  const open = (next: Action) => {
    menu.current?.hidePopover()
    setAction(next)
  }

  return (
    <>
      <button type="button" ref={trigger} className="workspace-more" title="管理工作区"
        aria-label={`管理工作区 ${workspace.name}`} popoverTarget={id} disabled={disabled}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <div id={id} popover="auto" ref={menu} className="workspace-management"
        role="group" aria-label={`管理 ${workspace.name}`}
        onKeyDown={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => open('rename')} disabled={disabled}>
          <Icon path="m4 16 12-12 4 4-12 12H4Zm10-10 4 4" />重命名
        </button>
        <button type="button" onClick={() => open('edit')} disabled={disabled}>
          <Icon path="M3 6h5m4 0h9M3 18h9m4 0h5M8 4h4v4H8zm4 12h4v4h-4z" />编辑工作区
        </button>
        <hr />
        <button type="button" className="danger" onClick={() => open('delete')}
          disabled={disabled}>
          <Icon path="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />删除工作区
        </button>
      </div>
      {action && (
        <WorkspaceDialog workspace={workspace} action={action} onUpdate={onUpdate}
          onClose={() => {
            setAction(null)
            trigger.current?.focus()
          }} />
      )}
    </>
  )
}

interface SessionProps {
  session: DesktopChatSession
  disabled: boolean
  onAction: (action: SessionAction) => Promise<boolean>
}

export function SessionActions({ session, disabled, onAction }: SessionProps) {
  const id = 'session-actions-' + session.id
  const menu = useRef<HTMLDivElement>(null)
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const modal = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    if (!dialog) return
    const element = modal.current!
    element.showModal()
    element.querySelector('input')?.select()
    return () => element.close()
  }, [dialog])

  const choose = (type: SessionAction['type']) => {
    menu.current?.hidePopover()
    if (type === 'rename' || type === 'delete') {
      setName(session.title)
      setDialog(type)
    } else {
      void onAction({ type })
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !dialog) return
    setBusy(true)
    await onAction(dialog === 'rename' ? { type: 'rename', title: name.trim() } : { type: 'delete' })
    setBusy(false)
    setDialog(null)
  }

  return (
    <div className="session-actions">
      <button type="button" className="workspace-more" title="管理对话" disabled={disabled}
        aria-label={`管理对话 ${session.title}`} popoverTarget={id}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <div id={id} ref={menu} popover="auto" className="workspace-management" role="group" aria-label="对话操作">
        {!session.archived && <button disabled={disabled} onClick={() => choose(session.pinned ? 'unpin' : 'pin')}>
          <Icon path="M9 3h10l-2 2v6l3 4H6l3-4V5ZM13 15v6" />{session.pinned ? '取消置顶' : '置顶'}
        </button>}
        <button disabled={disabled} onClick={() => choose('rename')}>
          <Icon path="m4 16 12-12 4 4-12 12H4Zm10-10 4 4" />重命名
        </button>
        <button disabled={disabled} onClick={() => choose(session.archived ? 'restore' : 'archive')}>
          <Icon path="M3 4h18v4H3zM5 8v12h14V8M10 12h4" />{session.archived ? '取消归档' : '归档'}
        </button>
        <hr />
        <button disabled={disabled} className="danger" onClick={() => choose('delete')}>
          <Icon path="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />删除
        </button>
      </div>
      {dialog && <dialog className="workspace-dialog" ref={modal} aria-label={dialog === 'rename' ? '重命名对话' : '删除对话'}
        onCancel={(event) => { event.preventDefault(); if (!busy) setDialog(null) }}>
        <form onSubmit={(event) => void submit(event)}>
          <h2>{dialog === 'rename' ? '重命名对话' : '删除对话'}</h2>
          {dialog === 'rename'
            ? <label>对话名称<input maxLength={255} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} /></label>
            : <p>确定删除「{session.title}」及其全部消息和执行记录？此操作无法撤销。</p>}
          <footer>
            <button type="button" disabled={busy} onClick={() => setDialog(null)}>取消</button>
            <button type="submit" className={dialog === 'delete' ? 'danger' : 'primary'}
              disabled={busy || (dialog === 'rename' && !name.trim())}>{dialog === 'delete' ? '删除' : '保存'}</button>
          </footer>
        </form>
      </dialog>}
    </div>
  )
}

function Icon({ path }: { path: string }) {
  return (
    <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
  )
}

function folderDisplayName(path: string): string {
  const folderName = path.match(/([^\\/]+)[\\/]*$/)?.[1]
  return !folderName || /^[A-Za-z]:$/.test(folderName) ? path : folderName
}

function useWorkspaceDialog() {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector('input')?.select()
    return () => element.close()
  }, [])

  return dialog
}

function WorkspaceDialog({ workspace, action, onUpdate, onClose }: Pick<Props, 'workspace' | 'onUpdate'> & {
  action: Action
  onClose: () => void
}) {
  const dialog = useWorkspaceDialog()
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
      const updated = deleting ? await api.deleteWorkspace(workspace.id)
        : moved ? await api.editWorkspace(workspace.id, name.trim(), path)
        : await api.renameWorkspace(workspace.id, name.trim())
      onClose()
      onUpdate(updated)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message.replace(/^.*Error: /, '') : String(reason))
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="workspace-dialog" aria-label={labels[action]}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={(event) => void submit(event)}>
        <h2>{labels[action]}</h2>
        {deleting ? (
          <p>确定删除「{workspace.name}」及其全部对话记录？此操作无法撤销，本地文件不会被删除。</p>
        ) : (
          <label>工作区名称
            <input value={name} maxLength={255} disabled={busy} onChange={(event) => setName(event.target.value)} />
          </label>
        )}
        {action === 'edit' && (
          <>
            <div className="directory-heading">工作目录</div>
            <div className="directory-list">
              <div className="directory-path" title={path} aria-label={path}>
                <Icon path={folderIcon} />
                <span>{folderLabel}</span>
              </div>
              <button className="directory-add" type="button" disabled={busy}
                title="选择新文件夹，保存后替换当前目录" onClick={() => void pick()}>
                <Icon path="M12 5v14M5 12h14" />添加文件夹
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
          <button type="button" onClick={onClose} disabled={busy}>取消</button>
          <button type="submit" className={deleting ? 'danger' : 'primary'}
            disabled={busy || (!deleting && (!name.trim() || (!moved && name.trim() === workspace.name)))}>
            {deleting ? '确认删除' : '保存'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}

export function CreateWorkspaceDialog({ onCreated, onClose }: {
  onCreated: (updated: DesktopWorkspace[]) => void
  onClose: () => void
}) {
  const dialog = useWorkspaceDialog()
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
    <dialog ref={dialog} className="create-workspace" aria-labelledby="create-workspace-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <form onSubmit={(event) => void submit(event)}>
        <header>
          <h2 id="create-workspace-title">新建工作区</h2>
          <button type="button" aria-label="关闭" disabled={busy} onClick={onClose}>
            <Icon path="M5 5l14 14M19 5 5 19" />
          </button>
        </header>
        <label htmlFor="workspace-name">工作区名称</label>
        <div className="workspace-name-field">
          <span><Icon path={folderIcon} /></span>
          <input id="workspace-name" maxLength={255} disabled={busy} value={displayName}
            placeholder="输入名称或使用文件夹名称" onChange={(event) => setName(event.target.value)} />
        </div>
        <div id="folder-caption">源文件夹</div>
        <div className="workspace-source" role="group" aria-labelledby="folder-caption">
          {path ? (
            <div className="workspace-source-name" title={path}>
              <Icon path={folderIcon} />
              <span>{folder}</span>
            </div>
          ) : <span>在此电脑上添加文件夹</span>}
          <button type="button" disabled={busy} onClick={() => void pick()}>
            <Icon path="M13 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h6l2 3h8a2 2 0 0 1 2 2v3M2 10h20m-4 4v8m-4-4h8" />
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
