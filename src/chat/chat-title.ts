import { redactSensitive } from '../core/index.js'

/** True when a title is empty or one of the legacy default placeholders. */
export function isDefaultTitle(title: string): boolean {
  return !title.trim() || title === '新对话' || title === '新聊天'
}

/** Derives a session title from the first prompt (max 32 chars, whitespace collapsed, secrets redacted). */
export function chatTitle(title: string, prompt = ''): string {
  if (!isDefaultTitle(title)) return title
  const text = Array.from(prompt).slice(0, 512).join('').trim().replace(/\s+/g, ' ')
  if (!text) return '新聊天'
  // tok_ tokens are covered by the core SECRET_PATTERNS; do not add local regexes here.
  const safe = String(redactSensitive(text))
  const chars = Array.from(safe)
  return chars.length > 32 ? chars.slice(0, 32).join('') + '…' : safe
}
