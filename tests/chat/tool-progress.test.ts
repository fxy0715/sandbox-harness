import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { AgentLoop, SessionService, type ApprovalRequest } from '../../src/core/index.js'
import { ApprovalGate, ToolProjection, toolHistory } from '../../src/chat/tool-progress.js'
import { FakeLlmAdapter } from '../../src/llm/index.js'
import { MemoryEventStore } from '../../src/session/index.js'
import { createBuiltInToolRegistry } from '../../src/tools/index.js'

it('approves once, denies a second write, and replays the live results in order', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'desktop-tools-'))
  try {
    const events = new MemoryEventStore()
    const session = await new SessionService(events).create({ workspaceRoot, defaultModel: 'fake' })
    const ids: string[] = []
    const gate = new ApprovalGate((request) => {
      if (!request) return
      ids.push(request.id)
      gate.decide(request.id, ids.length === 1 ? 'allow_once' : 'deny')
    })
    const projection = new ToolProjection()
    const states: string[] = []
    const loop = new AgentLoop({
      events,
      tools: createBuiltInToolRegistry(),
      policy: 'workspaceWrite',
      llm: new FakeLlmAdapter([
        {
          toolCalls: [
            { name: 'write_file', arguments: { path: 'a.txt', content: 'hello' } },
            { name: 'write_file', arguments: { path: 'b.txt', content: 'no' } },
            { name: 'read_file', arguments: { path: 'a.txt' } },
          ],
        },
        { content: 'done' },
      ]),
      approvalHandler: (request) => gate.ask(workspaceRoot, request),
      onEvent: (event) => {
        const tool = projection.update(event)
        if (tool) states.push(tool.state)
      },
    })
    expect((await loop.run({ session, prompt: 'test' })).run.status).toBe('completed')
    expect(new Set(ids).size).toBe(2)
    expect(states.filter((state) => state === 'running')).toHaveLength(2)
    expect(states.filter((state) => state === 'waiting')).toHaveLength(2)
    await expect(readFile(join(workspaceRoot, 'b.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
    const history = toolHistory(await events.read(session.id))
    expect(history.map((item) => item.tool?.state)).toEqual(['completed', 'denied', 'completed'])
    expect(history[2]?.tool?.output).toContain('hello')
  } finally {
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

it('rejects invalid decisions, expires requests and prevents replay', async () => {
  vi.useFakeTimers()
  try {
    let id = ''
    const gate = new ApprovalGate((request) => {
      if (request) id = request.id
    })
    const request: ApprovalRequest = {
      runId: 'r',
      toolName: 'run_shell',
      reason: '',
      toolDescription: '',
      argsSummary: '',
      call: { id: 'c', name: 'run_shell', arguments: { command: 'echo ok' }, status: 'pending' },
    }
    const pending = gate.ask('workspace', request)
    expect(() => gate.decide('wrong', 'allow_once')).toThrow()
    expect(() => gate.decide(id, 'always')).toThrow()
    vi.advanceTimersByTime(300000)
    expect(await pending).toBe('deny')
    expect(() => gate.decide(id, 'allow_once')).toThrow()
  } finally {
    vi.useRealTimers()
  }
})
