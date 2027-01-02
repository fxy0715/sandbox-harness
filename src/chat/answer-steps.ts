import type { DesktopChatEvent, DesktopTool } from './protocol.js'

/** Either a contiguous text/reasoning block or a tool card, in stream order. */
export type Step = { text: string; thinking: string } | DesktopTool

/**
 * Folds streaming events into the step list (pure, returns a new array):
 * consecutive text/reasoning deltas extend the trailing text block, while a
 * `tool_update` replaces the card with the same id in place or appends a new one.
 */
export function appendStep(steps: Step[], event: DesktopChatEvent): Step[] {
  if (event.type === 'tool_update') {
    const index = steps.findIndex((step) => 'id' in step && step.id === event.tool.id)
    if (index < 0) return [...steps, event.tool]
    return steps.map((step, i) => (i === index ? event.tool : step))
  }
  if (event.type !== 'text_delta' && event.type !== 'reasoning_delta') return steps
  const last = steps.at(-1)
  const continuing = last && 'text' in last
  const next = continuing ? { ...last } : { text: '', thinking: '' }
  if (event.type === 'text_delta') next.text += event.text
  else next.thinking += event.text
  return [...(continuing ? steps.slice(0, -1) : steps), next]
}
