import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentLoop, SessionService, type ToolCall } from '../../src/core/index.js'
import { reviewToolCall } from '../../src/core/approval-review.js'
import { toolHistory } from '../../src/chat/tool-progress.js'
import { FakeLlmAdapter } from '../../src/llm/index.js'
import { MemoryEventStore } from '../../src/session/index.js'
import { createBuiltInToolRegistry } from '../../src/tools/index.js'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'review-'))
  await writeFile(join(root, 'existing.md'), 'old')
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const call: ToolCall = {
  name: 'write_file',
  id: 'first',
  status: 'pending',
  arguments: { path: 'new.txt', content: 'hello' },
}

it('reviews calls separately without tools, persists the decision and falls back on overwrites', async () => {
  const events = new MemoryEventStore()
  const session = await new SessionService(events).create({ workspaceRoot: root, defaultModel: 'test' })
  const manual = vi.fn(() => 'deny' as const)
  const llm = new FakeLlmAdapter([
    { toolCalls: [call, { ...call, id: 'second' }] },
    { content: 'LOW', usage: { totalTokens: 7 } },
    { content: 'LOW' },
    { content: 'done' },
  ])
  const result = await new AgentLoop({
    events,
    llm,
    tools: createBuiltInToolRegistry(),
    approvalMode: 'assist',
    approvalHandler: manual,
  }).run({ session, prompt: 'Create new.txt' })
  expect(result.run.status).toBe('completed')
  expect(result.usage.totalTokens).toBe(7)
  expect(manual).toHaveBeenCalledTimes(1)
  expect(llm.requests[1]?.tools).toBeUndefined()
  expect(llm.requests[1]?.messages).toHaveLength(2)
  expect(await readFile(join(root, 'new.txt'), 'utf8')).toBe('hello')
  const history = toolHistory(await events.read(session.id))
  expect(history[0]?.tool).toMatchObject({ autoApproved: true, state: 'completed' })
  expect(history[1]?.tool?.state).toBe('denied')
})

it.each([
  ['run_shell', { command: 'pwd' }, 'low'],
  ['run_shell', { command: 'pwd && echo other' }, 'restricted'],
  ['run_shell', { command: 'Remove-Item a.txt' }, 'restricted'],
  ['write_file', { path: '../outside.txt', content: 'x' }, 'restricted'],
  ['write_file', { path: 'AGENTS.md', content: 'x' }, 'restricted'],
  ['write_file', { path: 'existing.md', content: 'x' }, 'restricted'],
  ['edit_file', { path: 'existing.md', oldText: 'old', newText: 'new' }, 'low'],
  ['edit_file', { path: 'existing.md', oldText: 'old', newText: 'new', replaceAll: true }, 'restricted'],
] as const)('applies local limits to %s %j', async (name, args, expected) => {
  const llm = new FakeLlmAdapter([{ content: 'LOW' }])
  expect((await reviewToolCall(llm, 'test', 'do it', root, { ...call, name, arguments: args })).review).toBe(expected)
})

it('falls back on uncertainty, truncated output, adapter errors and sensitive prompts', async () => {
  const llm = new FakeLlmAdapter([{ content: 'ASK' }, { content: 'LOW?' }, { content: 'LOW', finishReason: 'length' }])
  for (const review of ['manual', 'unavailable', 'unavailable', 'unavailable']) {
    expect((await reviewToolCall(llm, 'test', 'test', root, call)).review).toBe(review)
  }
  expect((await reviewToolCall(llm, 'test', 'tok_example', root, call)).review).toBe('restricted')
  expect(llm.requests).toHaveLength(4)
})

it('never overwrites a file created between review and execution', async () => {
  await writeFile(join(root, 'new.txt'), 'keep')
  const result = await createBuiltInToolRegistry().execute(call, { workspaceRoot: root, autoApproved: true })
  expect(result.isError).toBe(true)
  expect(await readFile(join(root, 'new.txt'), 'utf8')).toBe('keep')
})

it('only skips per-call approval in full mode, while preserving the read-only policy', async () => {
  for (const policy of ['readOnly', 'workspaceWrite'] as const) {
    const events = new MemoryEventStore()
    const session = await new SessionService(events).create({ workspaceRoot: root, defaultModel: 'test' })
    const manual = vi.fn(() => 'deny' as const)
    const llm = new FakeLlmAdapter([
      { toolCalls: [{ name: 'write_file', arguments: { path: 'existing.md', content: 'changed' } }] },
      { content: 'done' },
    ])
    await new AgentLoop({
      events,
      llm,
      policy,
      tools: createBuiltInToolRegistry(),
      approvalMode: 'full',
      approvalHandler: manual,
    }).run({ session, prompt: 'update existing.md' })
    expect(manual).not.toHaveBeenCalled()
    expect(llm.requests).toHaveLength(2)
    const allowed = policy === 'workspaceWrite'
    expect(await readFile(join(root, 'existing.md'), 'utf8')).toBe(allowed ? 'changed' : 'old')
    const [message] = toolHistory(await events.read(session.id))
    expect(Boolean(message?.tool?.fullAccess)).toBe(allowed)
  }
})
