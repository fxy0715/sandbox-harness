import { useState } from 'react'

interface Props {
  error: string
  onConnect: (token: string) => void
}

/** First-run gate: asks for the bearer token printed by `pnpm serve`. */
export function TokenGate({ error, onConnect }: Props) {
  const [draft, setDraft] = useState('')

  return (
    <div className="token-gate" data-testid="token-gate">
      <h1>sandbox-harness Web</h1>
      <p>输入 `pnpm serve` 启动时打印的访问令牌。</p>
      <input
        data-testid="token-input"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder="访问令牌"
      />
      <button
        data-testid="token-submit"
        onClick={() => onConnect(draft)}
        disabled={draft.trim().length === 0}
      >连接</button>
      {error && <p className="error">{error}</p>}
    </div>
  )
}
