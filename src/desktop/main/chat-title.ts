import { redactSensitive } from '../../core/index.js'

export function isDefaultTitle(title: string): boolean {
  return !title.trim() || title === '新对话' || title === '新聊天'
}

export function chatTitle(title: string, prompt = ''): string {
  if (!isDefaultTitle(title)) return title
  const text = Array.from(prompt).slice(0, 512).join('').trim().replace(/\s+/g, ' ')
  if (!text) return '新聊天'
  const safe = String(redactSensitive(text)).replace(/\btok_[\w-]+/gi, '[REDACTED]')
  const chars = Array.from(safe)
  return chars.length > 32 ? chars.slice(0, 32).join('') + '…' : safe
}
