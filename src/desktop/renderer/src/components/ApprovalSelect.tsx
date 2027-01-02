import { useEffect, useRef, useState } from 'react'
import type { ApprovalMode } from '../../../shared/ipc.js'

const options = [
  {
    id: 'ask',
    label: '请求批准',
    description: '修改文件或执行命令前，先询问你。',
    icon: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6L12 3ZM12 8v4m0 3v.3',
  },
  {
    id: 'assist',
    label: '帮我批准',
    description: '模型评估后自动批准低风险操作，消耗额外用量。',
    icon: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6L12 3Zm-4 9 3 3 5-6',
  },
  {
    id: 'full',
    label: '完全访问权限',
    description: '直接修改文件、执行命令，可能影响工作区外的文件。',
    icon: 'M6 10V7a5 5 0 0 1 10 0M5 10h14v11H5zM12 14v3',
  },
] as const

interface Props {
  value: ApprovalMode
  disabled: boolean
  canAssist: boolean
  onChange: (mode: ApprovalMode) => void
}

function Icon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  )
}

/** Popover selector for the chat's approval mode (`ask` / `assist` / `full`). */
export function ApprovalSelect({ value, disabled, canAssist, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const current = options.find((option) => option.id === value) ?? options[0]

  useEffect(() => {
    if (disabled) setOpen(false)
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    root.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
    return () => document.removeEventListener('pointerdown', outside)
  }, [open, disabled])

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <div
      className="approval-select"
      ref={root}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) close()
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        if (!open) return setOpen(true)
        const items = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:enabled'),
        )
        const index = items.findIndex((item) => item === document.activeElement)
        items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
      }}
    >
      <button
        type="button"
        className="model-trigger"
        ref={trigger}
        disabled={disabled}
        data-mode={value}
        aria-haspopup="menu"
        aria-expanded={open}
        title="选择审批模式"
        onClick={() => setOpen(!open)}
      >
        <Icon path={current.icon} />
        {current.label}
        <Icon path={open ? 'm7 10 5 5 5-5' : 'm7 14 5-5 5 5'} />
      </button>
      {open && (
        <div className="model-menu approval-menu" role="menu" aria-label="审批模式">
          {options.map((option) => {
            const unavailable = option.id === 'assist' && !canAssist
            return (
              <button
                type="button"
                role="menuitemradio"
                key={option.id}
                data-mode={option.id}
                disabled={unavailable}
                aria-checked={option.id === value}
                onClick={() => {
                  close()
                  if (option.id !== value) onChange(option.id)
                }}
              >
                <Icon path={option.icon} />
                <span>
                  {option.label}
                  <small>{unavailable ? '请先选择真实模型。' : option.description}</small>
                </span>
                {option.id === value && <Icon path="m5 12 4 4L19 6" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
