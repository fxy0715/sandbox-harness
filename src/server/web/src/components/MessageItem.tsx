import type { DesktopChatMessage } from '../api.js'
import { ToolCard } from './ToolCard.js'

/** A persisted transcript entry: plain user/assistant text or a tool card. */
export function HistoryMessage({ message }: { message: DesktopChatMessage }) {
  if (message.role === 'tool' && message.tool) return <ToolCard tool={message.tool} />
  const text = message.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text)
    .join('')
  if (!text) return null
  return (
    <div className={`bubble ${message.role}`} data-testid={`message-${message.role}`}>
      <div className="bubble-text">{text}</div>
    </div>
  )
}

/** Assistant text streamed during the current run. */
export function StreamingText({ text, thinking }: { text: string; thinking: string }) {
  if (!text && !thinking) return null
  return (
    <div className="bubble assistant streaming" data-testid="streaming-text">
      {thinking && <div className="thinking">{thinking}</div>}
      <div className="bubble-text">{text}</div>
    </div>
  )
}
