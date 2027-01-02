import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { DesktopChatSession, SessionAction } from '../../../shared/ipc.js'
import { MenuIcon } from './icons.js'

interface Props {
  session: DesktopChatSession
  disabled: boolean
  onAction: (action: SessionAction) => Promise<boolean>
}

/** Per-session overflow menu (pin/unpin, rename, archive/restore, delete) with its confirmation dialog. */
export function SessionActions({ session, disabled, onAction }: Props) {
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
      <button
        type="button"
        className="workspace-more"
        title="管理对话"
        disabled={disabled}
        aria-label={`管理对话 ${session.title}`}
        popoverTarget={id}
      >
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="5" cy="12" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="19" cy="12" r="1.8" />
        </svg>
      </button>
      <div id={id} ref={menu} popover="auto" className="workspace-management" role="group" aria-label="对话操作">
        {!session.archived && (
          <button disabled={disabled} onClick={() => choose(session.pinned ? 'unpin' : 'pin')}>
            <MenuIcon path="M9 3h10l-2 2v6l3 4H6l3-4V5ZM13 15v6" />
            {session.pinned ? '取消置顶' : '置顶'}
          </button>
        )}
        <button disabled={disabled} onClick={() => choose('rename')}>
          <MenuIcon path="m4 16 12-12 4 4-12 12H4Zm10-10 4 4" />
          重命名
        </button>
        <button disabled={disabled} onClick={() => choose(session.archived ? 'restore' : 'archive')}>
          <MenuIcon path="M3 4h18v4H3zM5 8v12h14V8M10 12h4" />
          {session.archived ? '取消归档' : '归档'}
        </button>
        <hr />
        <button disabled={disabled} className="danger" onClick={() => choose('delete')}>
          <MenuIcon path="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
          删除
        </button>
      </div>
      {dialog && (
        <dialog
          className="workspace-dialog"
          ref={modal}
          aria-label={dialog === 'rename' ? '重命名对话' : '删除对话'}
          onCancel={(event) => {
            event.preventDefault()
            if (!busy) setDialog(null)
          }}
        >
          <form onSubmit={(event) => void submit(event)}>
            <h2>{dialog === 'rename' ? '重命名对话' : '删除对话'}</h2>
            {dialog === 'rename' ? (
              <label>
                对话名称
                <input maxLength={255} value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
              </label>
            ) : (
              <p>确定删除「{session.title}」及其全部消息和执行记录？此操作无法撤销。</p>
            )}
            <footer>
              <button type="button" disabled={busy} onClick={() => setDialog(null)}>
                取消
              </button>
              <button
                type="submit"
                className={dialog === 'delete' ? 'danger' : 'primary'}
                disabled={busy || (dialog === 'rename' && !name.trim())}
              >
                {dialog === 'delete' ? '删除' : '保存'}
              </button>
            </footer>
          </form>
        </dialog>
      )}
    </div>
  )
}
