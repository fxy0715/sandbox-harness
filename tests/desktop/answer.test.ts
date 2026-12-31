import { expect, it } from 'vitest'
import { appendStep, type Step } from '../../src/desktop/renderer/src/answer-steps.js'

it('keeps streamed text on either side of a tool and updates its status in place', () => {
  const sessionId = 'session'
  const tool = { id: '1', name: 'read_file', args: '{}' }
  let steps: Step[] = []
  steps = appendStep(steps, { type: 'text_delta', sessionId, text: 'Checking' })
  steps = appendStep(steps, { type: 'tool_update', sessionId, tool: { ...tool, state: 'running' } })
  steps = appendStep(steps, { type: 'tool_update', sessionId, tool: { ...tool, state: 'completed' } })
  steps = appendStep(steps, { type: 'text_delta', sessionId, text: 'All ' })
  steps = appendStep(steps, { type: 'text_delta', sessionId, text: 'done' })
  expect(steps).toEqual([
    { text: 'Checking', thinking: '' },
    { ...tool, state: 'completed' },
    { text: 'All done', thinking: '' },
  ])
})
