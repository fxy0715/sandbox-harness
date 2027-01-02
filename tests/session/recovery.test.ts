import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { recoverSnapshot, JsonlEventStore } from '../../src/session/index.js'
import type { HarnessEvent } from '../../src/core/types.js'

let seq = 0
function event(partial: { type: HarnessEvent['type']; payload: unknown; runId?: string }): HarnessEvent {
  seq += 1
  return {
    id: `event-${seq}`,
    sessionId: 'session-1',
    seq,
    schemaVersion: 1,
    createdAt: '2027-01-01T00:00:00.000Z',
    ...partial,
  }
}

function sessionCreated(): HarnessEvent {
  return event({
    type: 'session.created',
    payload: {
      id: 'session-1',
      title: 'recovery test',
      workspaceRoot: process.cwd(),
      createdAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:00:00.000Z',
      defaultModel: 'fake',
    },
  })
}

describe('recoverSnapshot (JSONL crash recovery)', () => {
  it('marks runs without terminal events as interrupted and preserves assistant text', () => {
    const snapshot = recoverSnapshot(
      [
        sessionCreated(),
        event({
          runId: 'run-1',
          type: 'run.started',
          payload: {
            run: {
              id: 'run-1',
              sessionId: 'session-1',
              status: 'running',
              model: 'fake',
              startedAt: '2027-01-01T00:00:01.000Z',
            },
          },
        }),
        event({
          runId: 'run-1',
          type: 'message.appended',
          payload: {
            id: 'm1',
            sessionId: 'session-1',
            runId: 'run-1',
            seq: 2,
            role: 'assistant',
            content: [{ type: 'text', text: 'partial answer' }],
          },
        }),
      ],
      { now: '2027-01-01T01:00:00.000Z' },
    )

    expect(snapshot.runs[0]).toMatchObject({ id: 'run-1', status: 'interrupted', endedAt: '2027-01-01T01:00:00.000Z' })
    expect(snapshot.recoveredRunIds).toEqual(['run-1'])
    const assistant = snapshot.messages.find((message) => message.role === 'assistant')
    expect(assistant?.content).toEqual([{ type: 'text', text: 'partial answer' }])
  })

  it('marks waiting_approval runs as interrupted', () => {
    const snapshot = recoverSnapshot([
      sessionCreated(),
      event({
        runId: 'run-1',
        type: 'run.started',
        payload: {
          run: {
            id: 'run-1',
            sessionId: 'session-1',
            status: 'waiting_approval',
            model: 'fake',
            startedAt: '2027-01-01T00:00:01.000Z',
          },
        },
      }),
    ])

    expect(snapshot.runs[0]?.status).toBe('interrupted')
    expect(snapshot.recoveredRunIds).toEqual(['run-1'])
  })

  it('marks pending tool calls as interrupted while terminal ones stay untouched', () => {
    const snapshot = recoverSnapshot([
      sessionCreated(),
      event({
        runId: 'run-1',
        type: 'run.started',
        payload: {
          run: {
            id: 'run-1',
            sessionId: 'session-1',
            status: 'running',
            model: 'fake',
            startedAt: '2027-01-01T00:00:01.000Z',
          },
        },
      }),
      event({
        runId: 'run-1',
        type: 'tool.requested',
        payload: { id: 'call-1', name: 'run_shell', arguments: { command: 'pwd' }, status: 'pending' },
      }),
      event({
        runId: 'run-1',
        type: 'tool.requested',
        payload: { id: 'call-2', name: 'read_file', arguments: { path: 'README.md' }, status: 'pending' },
      }),
      event({ runId: 'run-1', type: 'approval.resolved', payload: { callId: 'call-2', decision: 'allow_once' } }),
      event({ runId: 'run-1', type: 'tool.started', payload: { callId: 'call-2', startedAt: 1 } }),
    ])

    const states = new Map(snapshot.toolCalls.map((call) => [call.id, call.status]))
    // requested but never approved: interrupted (unconfirmed whether it ran)
    expect(states.get('call-1')).toBe('interrupted')
    // approved and started but no result: interrupted (unconfirmed outcome)
    expect(states.get('call-2')).toBe('interrupted')
    expect(snapshot.interruptedToolCallIds).toEqual(['call-1', 'call-2'])
  })

  it('keeps denied, completed, failed and cancelled terminal states as-is', () => {
    const snapshot = recoverSnapshot([
      sessionCreated(),
      event({
        runId: 'run-1',
        type: 'run.started',
        payload: {
          run: {
            id: 'run-1',
            sessionId: 'session-1',
            status: 'running',
            model: 'fake',
            startedAt: '2027-01-01T00:00:01.000Z',
          },
        },
      }),
      event({
        runId: 'run-1',
        type: 'tool.requested',
        payload: { id: 'call-1', name: 'write_file', arguments: {}, status: 'pending' },
      }),
      event({ runId: 'run-1', type: 'approval.resolved', payload: { callId: 'call-1', decision: 'deny' } }),
      event({
        runId: 'run-1',
        type: 'tool.requested',
        payload: { id: 'call-2', name: 'read_file', arguments: {}, status: 'pending' },
      }),
      event({ runId: 'run-1', type: 'tool.started', payload: { callId: 'call-2', startedAt: 1 } }),
      event({
        runId: 'run-1',
        type: 'tool.completed',
        payload: { result: { callId: 'call-2', content: 'ok', isError: false } },
      }),
      event({
        runId: 'run-1',
        type: 'tool.requested',
        payload: { id: 'call-3', name: 'read_file', arguments: {}, status: 'pending' },
      }),
      event({ runId: 'run-1', type: 'tool.started', payload: { callId: 'call-3', startedAt: 2 } }),
      event({
        runId: 'run-1',
        type: 'tool.completed',
        payload: { result: { callId: 'call-3', content: 'boom', isError: true } },
      }),
      event({
        runId: 'run-2',
        type: 'run.started',
        payload: {
          run: {
            id: 'run-2',
            sessionId: 'session-1',
            status: 'running',
            model: 'fake',
            startedAt: '2027-01-01T00:00:05.000Z',
          },
        },
      }),
      event({ runId: 'run-2', type: 'run.cancelled', payload: { reason: 'user' } }),
    ])

    const states = new Map(snapshot.toolCalls.map((call) => [call.id, call.status]))
    expect(states.get('call-1')).toBe('denied')
    expect(states.get('call-2')).toBe('succeeded')
    expect(states.get('call-3')).toBe('failed')
    expect(snapshot.interruptedToolCallIds).toEqual([])

    const runs = new Map(snapshot.runs.map((run) => [run.id, run.status]))
    expect(runs.get('run-1')).toBe('interrupted')
    expect(runs.get('run-2')).toBe('cancelled')
  })

  it('is idempotent across repeated recoveries', () => {
    const events = [
      sessionCreated(),
      event({
        runId: 'run-1',
        type: 'run.started',
        payload: {
          run: {
            id: 'run-1',
            sessionId: 'session-1',
            status: 'running',
            model: 'fake',
            startedAt: '2027-01-01T00:00:01.000Z',
          },
        },
      }),
    ]
    const first = recoverSnapshot(events, { now: '2027-01-01T01:00:00.000Z' })
    const second = recoverSnapshot(events, { now: '2027-01-01T01:00:00.000Z' })
    expect(second).toEqual(first)
  })

  it('recovers from a JSONL log after a restart', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'sandbox-harness-recovery-'))
    try {
      const store = new JsonlEventStore(dataDir)
      await store.append(sessionCreated())
      await store.append(
        event({
          runId: 'run-1',
          type: 'run.started',
          payload: {
            run: {
              id: 'run-1',
              sessionId: 'session-1',
              status: 'running',
              model: 'fake',
              startedAt: '2027-01-01T00:00:01.000Z',
            },
          },
        }),
      )
      await store.append(event({ runId: 'run-1', type: 'model.delta', payload: { text: 'partial' } }))
      await store.append(
        event({
          runId: 'run-1',
          type: 'message.appended',
          payload: {
            id: 'm1',
            sessionId: 'session-1',
            runId: 'run-1',
            seq: 4,
            role: 'assistant',
            content: [{ type: 'text', text: 'partial answer' }],
          },
        }),
      )

      // Simulate a restart: a fresh store instance replays the same log.
      const restarted = new JsonlEventStore(dataDir)
      const events = await restarted.read('session-1')
      const snapshot = recoverSnapshot(events)

      expect(snapshot.runs[0]).toMatchObject({ id: 'run-1', status: 'interrupted' })
      expect(snapshot.recoveredRunIds).toEqual(['run-1'])
      expect(snapshot.session).toMatchObject({ id: 'session-1', title: 'recovery test' })
      const assistant = snapshot.messages.find((message) => message.role === 'assistant')
      expect(assistant?.content).toEqual([{ type: 'text', text: 'partial answer' }])
      expect(snapshot.lastSeq).toBe(4)
    } finally {
      await rm(dataDir, { recursive: true, force: true })
    }
  })
})
