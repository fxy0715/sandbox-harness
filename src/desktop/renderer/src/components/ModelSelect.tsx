import { useEffect, useRef, useState } from 'react'

import type { DesktopModelOption } from '../../../shared/ipc.js'

interface ModelSelectProps {
  options: DesktopModelOption[]
  value: string
  disabled?: boolean
  onChange: (model: string) => void
}

/** Searchable popover model picker used by the composer toolbar. */
export function ModelSelect({ options, value, disabled = false, onChange }: ModelSelectProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const selected = options.find((option) => option.id === value) ?? { id: value, label: value }
  const normalizedQuery = query.trim().toLowerCase()
  const filteredOptions = normalizedQuery
    ? options.filter(
        (option) =>
          option.label.toLowerCase().includes(normalizedQuery) || option.id.toLowerCase().includes(normalizedQuery),
      )
    : options

  useEffect(() => {
    if (!open) return

    const handlePointerDown = (event: PointerEvent): void => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }

    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  useEffect(() => {
    if (disabled) setOpen(false)
  }, [disabled])

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    const frame = requestAnimationFrame(() => {
      searchRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [open])

  const selectOption = (model: string): void => {
    onChange(model)
    setQuery('')
    setOpen(false)
  }

  return (
    <div className="model-select" ref={rootRef}>
      <button
        type="button"
        className={`model-trigger${open ? ' open' : ''}`}
        onClick={() => setOpen((previous) => !previous)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="选择模型"
        title="切换模型"
      >
        <span className="model-trigger-label">模型</span>
        <span className="model-trigger-value">{selected.label}</span>
        <svg
          className="model-chevron"
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div className="model-menu" role="dialog" aria-label="选择模型">
          <div className="model-search">
            <svg
              viewBox="0 0 24 24"
              width="14"
              height="14"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  setOpen(false)
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  const first = filteredOptions[0]
                  if (first) selectOption(first.id)
                }
              }}
              placeholder="搜索模型名称…"
              aria-label="搜索模型"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          <div className="model-options" role="listbox" aria-label="模型列表">
            {filteredOptions.length === 0 ? (
              <p className="model-empty">没有匹配的模型</p>
            ) : (
              filteredOptions.map((option) => {
                const active = option.id === value
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`model-option${active ? ' active' : ''}`}
                    onClick={() => selectOption(option.id)}
                  >
                    <span className="model-option-name">{option.label}</span>
                    {active && (
                      <svg
                        viewBox="0 0 24 24"
                        width="14"
                        height="14"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2.4"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <path d="m5 12 4 4 10-10" />
                      </svg>
                    )}
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}
