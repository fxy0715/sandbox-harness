import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { HarnessEvent, Message, NewHarnessEvent, Session, ToolCall } from '../../src/core/index.js'
import { JsonlEventStore, MemoryEventStore, replayEvents } from '../../src/session/index.js'

const createdAt = '2026-12-31T00:00:00.000Z'
const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function event(
  id: string,
  sessionId: string,
  type: HarnessEvent['type'],
  payload: unknown,
  runId?: string,
): NewHarnessEvent {
  return {
    id,
    sessionId,
    ...(runId ? { runId } : {}),
    schemaVersion: 1,
    type,
    payload,
    createdAt,
  }
}

function sampleEvents(sessionId: string): NewHarnessEvent[] {
  const session: Session = {
    id: sessionId,
    title: 'Replay test',
    workspaceRoot: '/workspace',
    createdAt,
    updatedAt: createdAt,
    defaultModel: 'fake',
  }
  const run = {
    id: 'run-1',
    sessionId,
    status: 'running' as const,
    model: 'fake',
    startedAt: createdAt,
  }
  const message: Message = {
    id: 'message-1',
    runId: 'run-1',
    role: 'user',
    content: [{ type: 'text', text: 'hello' }],
    createdAt,
  }
  const toolCall: ToolCall = {
    id: 'call-1',
    name: 'read_file',
    arguments: { path: 'README.md' },
    status: 'pending',
  }

  return [
    event('event-1', sessionId, 'session.created', session),
    event('event-2', sessionId, 'run.started', { run, input: 'hello' }, 'run-1'),
    event('event-3', sessionId, 'message.appended', message, 'run-1'),
    event('event-4', sessionId, 'tool.requested', toolCall, 'run-1'),
    event('event-5', sessionId, 'tool.started', { callId: 'call-1', startedAt: createdAt }, 'run-1'),
    event(
      'event-6',
      sessionId,
      'tool.completed',
      {
        result: { callId: 'call-1', content: '1\\tHello', isError: false, truncated: false },
        durationMs: 3,
      },
      'run-1',
    ),
    event(
      'event-7',
      sessionId,
      'run.completed',
      {
        finishReason: 'stop',
        usage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
      },
      'run-1',
    ),
  ]
}

describe('event stores and replay', () => {
  it('assigns strictly increasing per-session seq and replays memory and JSONL identically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sandbox-harness-events-'))
    tempDirs.push(dir)

    const memory = new MemoryEventStore()
    const jsonl = new JsonlEventStore(dir)
    const events = sampleEvents('session-1')

    for (const item of events) {
      await memory.append(item)
      await jsonl.append(item)
    }

    const memoryEvents = await memory.read('session-1')
    const jsonlEvents = await jsonl.read('session-1')

    expect(memoryEvents.map((item) => item.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(jsonlEvents).toEqual(memoryEvents)
    expect(replayEvents(jsonlEvents)).toEqual(replayEvents(memoryEvents))

    const state = replayEvents(jsonlEvents)
    expect(state.session?.id).toBe('session-1')
    expect(state.runs[0]?.status).toBe('completed')
    expect(state.runs[0]?.endedAt).toBe(createdAt)
    expect(state.messages).toHaveLength(1)
    expect(state.toolCalls[0]?.status).toBe('succeeded')
    expect(state.lastSeq).toBe(7)
  })

  it('keeps sequence numbers independent across sessions and returns empty for missing JSONL', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'sandbox-harness-events-'))
    tempDirs.push(dir)

    const memory = new MemoryEventStore()
    const jsonl = new JsonlEventStore(dir)
    const first = sampleEvents('session-a')[0] as NewHarnessEvent
    const second = sampleEvents('session-b')[0] as NewHarnessEvent

    expect((await memory.append(first)).seq).toBe(1)
    expect((await memory.append(second)).seq).toBe(1)
    expect((await jsonl.append(first)).seq).toBe(1)
    expect((await jsonl.append(second)).seq).toBe(1)
    expect(await jsonl.read('missing')).toEqual([])
  })
})
