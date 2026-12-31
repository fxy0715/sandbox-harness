import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { AgentLoop, SessionService, type Session } from '../../src/core/index.js'
import { FakeLlmAdapter, type LlmAdapter } from '../../src/llm/index.js'
import { MemoryEventStore, replayEvents } from '../../src/session/index.js'
import { createBuiltInToolRegistry } from '../../src/tools/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function createWorkspace(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sandbox-harness-loop-'))
  tempDirs.push(dir)
  await writeFile(join(dir, 'hello.txt'), 'hello world\n', 'utf8')
  return dir
}

function deterministicDeps() {
  let sequence = 0
  let tick = 0
  return {
    idFactory: () => `id-${++sequence}`,
    now: () => new Date(Date.UTC(2026, 0, 1, 0, 0, 0, tick++)).toISOString(),
  }
}

async function createSession(events: MemoryEventStore, workspaceRoot: string): Promise<Session> {
  const service = new SessionService(events, deterministicDeps())
  return service.create({
    id: 'session-1',
    workspaceRoot,
    defaultModel: 'fake',
  })
}

describe('AgentLoop', () => {
  it.each([false, true])('serializes streamed writes and reports storage failures (fail=%s)', async (fail) => {
    const events = new MemoryEventStore()
    const session = await createSession(events, await createWorkspace())
    const append = events.append.bind(events)
    let busy = false
    let overlap = false
    const seen: unknown[] = []
    events.append = async (event) => {
      if (busy) overlap = true
      if (event.type === 'model.delta') {
        busy = true
        seen.push(event.payload)
        await Promise.resolve()
        busy = false
        if (fail) throw new Error('delta write failed')
      }
      return append(event)
    }
    const loop = new AgentLoop({
      events, tools: createBuiltInToolRegistry(),
      llm: {
        async streamChat(_request, emit) {
          emit({ type: 'text_delta', text: 'a' })
          emit({ type: 'text_delta', text: 'b' })
          return { content: 'ab', toolCalls: [], finishReason: 'stop',
            usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
        },
      },
    })
    const result = await loop.run({ session, prompt: 'test' })
    expect(overlap).toBe(false)
    expect(seen).toEqual((fail ? ['a'] : ['a', 'b']).map((text) => ({ type: 'text_delta', text })))
    expect(result.run.status).toBe(fail ? 'failed' : 'completed')
  })

  it('runs multiple deterministic fake-model tool turns and records replayable events', async () => {
    const workspace = await createWorkspace()
    const events = new MemoryEventStore()
    const session = await createSession(events, workspace)
    const llm = new FakeLlmAdapter([
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: 'hello.txt' } }],
        finishReason: 'tool_calls',
      },
      { content: 'The file says hello.', finishReason: 'stop' },
    ])
    const deps = deterministicDeps()
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      maxTurns: 5,
      ...deps,
    })

    const result = await loop.run({ session, prompt: 'Read hello.txt' })

    expect(result.run.status).toBe('completed')
    expect(result.finalMessage?.content).toEqual([{ type: 'text', text: 'The file says hello.' }])
    expect(llm.requests).toHaveLength(2)
    const secondRequest = llm.requests[1]
    expect(secondRequest?.messages.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: 'call-1',
    })
    expect(secondRequest?.messages.at(-1)?.content).toContain('hello world')

    const stored = await events.read(session.id)
    expect(stored.map((item) => item.seq)).toEqual(
      Array.from({ length: stored.length }, (_, index) => index + 1),
    )
    expect(stored.map((item) => item.type)).toEqual(
      expect.arrayContaining([
        'run.started',
        'tool.requested',
        'tool.started',
        'tool.completed',
        'run.completed',
      ]),
    )

    const state = replayEvents(stored)
    expect(state.runs[0]?.status).toBe('completed')
    expect(state.toolCalls[0]?.status).toBe('succeeded')
    expect(state.messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
  })

  it('backfills tool failures as isError results instead of aborting the run', async () => {
    const workspace = await createWorkspace()
    const events = new MemoryEventStore()
    const session = await createSession(events, workspace)
    const llm = new FakeLlmAdapter([
      {
        toolCalls: [{ id: 'call-missing', name: 'read_file', arguments: { path: 'missing.txt' } }],
        finishReason: 'tool_calls',
      },
      { content: 'The file is missing.', finishReason: 'stop' },
    ])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      ...deterministicDeps(),
    })

    const result = await loop.run({ session, prompt: 'Read missing.txt' })

    expect(result.run.status).toBe('completed')
    expect(llm.requests[1]?.messages.at(-1)?.content).toContain('ENOENT')
    const state = replayEvents(await events.read(session.id))
    expect(state.toolCalls[0]?.status).toBe('failed')
    expect(state.messages.find((message) => message.role === 'tool')?.meta).toMatchObject({
      isError: true,
    })
  })

  it('fails with MAX_TURNS_EXCEEDED when the default turn budget is exhausted', async () => {
    const workspace = await createWorkspace()
    const events = new MemoryEventStore()
    const session = await createSession(events, workspace)
    const llm = new FakeLlmAdapter((_request, index) => ({
      toolCalls: [
        {
          id: `call-${index + 1}`,
          name: 'glob',
          arguments: { pattern: 'hello.txt' },
        },
      ],
      finishReason: 'tool_calls',
    }))
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      ...deterministicDeps(),
    })

    const result = await loop.run({ session, prompt: 'Loop forever' })

    expect(result.run.status).toBe('failed')
    expect(result.error?.code).toBe('MAX_TURNS_EXCEEDED')
    expect(llm.requests).toHaveLength(20)
    const state = replayEvents(await events.read(session.id))
    expect(state.runs[0]?.status).toBe('failed')
    const failedEvent = (await events.read(session.id)).at(-1)
    expect(failedEvent?.type).toBe('run.failed')
    expect((failedEvent?.payload as { error: { code: string } }).error.code).toBe('MAX_TURNS_EXCEEDED')
  })

  it('records run.cancelled when the signal is already aborted', async () => {
    const workspace = await createWorkspace()
    const events = new MemoryEventStore()
    const session = await createSession(events, workspace)
    const llm = new FakeLlmAdapter([{ content: 'should not run', finishReason: 'stop' }])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      ...deterministicDeps(),
    })
    const controller = new AbortController()
    controller.abort()

    const result = await loop.run({ session, prompt: 'Cancel me', signal: controller.signal })

    expect(result.run.status).toBe('cancelled')
    expect(result.error?.code).toBe('RUN_CANCELLED')
    expect(llm.requests).toHaveLength(0)
    const stored = await events.read(session.id)
    expect(stored.at(-1)?.type).toBe('run.cancelled')
    expect(replayEvents(stored).runs[0]?.status).toBe('cancelled')
  })

  it('cancels mid-run when aborted during a model turn', async () => {
    const workspace = await createWorkspace()
    const events = new MemoryEventStore()
    const session = await createSession(events, workspace)
    const controller = new AbortController()
    const llm: LlmAdapter = {
      async streamChat(_request, onEvent) {
        onEvent({ type: 'text_delta', text: 'partial' })
        controller.abort()
        return {
          content: 'partial',
          toolCalls: [
            { id: 'call-1', name: 'read_file', arguments: { path: 'hello.txt' }, status: 'pending' },
          ],
          finishReason: 'tool_calls',
          usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
        }
      },
    }
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      ...deterministicDeps(),
    })

    const result = await loop.run({
      session,
      prompt: 'Abort mid-run',
      signal: controller.signal,
    })

    expect(result.run.status).toBe('cancelled')
    const stored = await events.read(session.id)
    expect(stored.at(-1)?.type).toBe('run.cancelled')
    expect(stored.some((item) => item.type === 'tool.started')).toBe(false)
    expect(replayEvents(stored).runs[0]?.status).toBe('cancelled')
  })
})
