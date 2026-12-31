import { access, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  AgentLoop,
  SessionService,
  type ApprovalHandler,
  type Session,
} from '../../src/core/index.js'
import { FakeLlmAdapter } from '../../src/llm/index.js'
import { MemoryEventStore, replayEvents } from '../../src/session/index.js'
import { createBuiltInToolRegistry } from '../../src/tools/index.js'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function setup() {
  const workspace = await mkdtemp(join(tmpdir(), 'sandbox-harness-approval-'))
  tempDirs.push(workspace)
  await writeFile(join(workspace, 'existing.txt'), 'existing', 'utf8')
  const events = new MemoryEventStore()
  const session: Session = await new SessionService(events).create({
    id: 'session-approval',
    workspaceRoot: workspace,
    defaultModel: 'fake',
  })
  return { workspace, events, session }
}

function writeTurn() {
  return {
    toolCalls: [
      {
        id: 'call-write',
        name: 'write_file',
        arguments: { path: 'new.txt', content: 'hello' },
      },
    ],
    finishReason: 'tool_calls' as const,
  }
}

describe('AgentLoop permissions and approval', () => {
  it('asks for approval and runs an allowed write tool', async () => {
    const { workspace, events, session } = await setup()
    const requests: number[] = []
    const approvalHandler: ApprovalHandler = () => {
      requests.push(1)
      return 'allow_once'
    }
    const llm = new FakeLlmAdapter([writeTurn(), { content: 'written', finishReason: 'stop' }])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      policy: 'workspaceWrite',
      approvalHandler,
    })

    const result = await loop.run({ session, prompt: 'write new.txt' })

    expect(result.run.status).toBe('completed')
    expect(requests).toHaveLength(1)
    expect(await access(join(workspace, 'new.txt')).then(() => true)).toBe(true)
    const state = replayEvents(await events.read(session.id))
    expect(state.toolCalls[0]?.status).toBe('succeeded')
    expect((await events.read(session.id)).map((event) => event.type)).toEqual(
      expect.arrayContaining(['approval.requested', 'approval.resolved']),
    )
  })

  it('backfills a user denial as an error result without executing the tool', async () => {
    const { workspace, events, session } = await setup()
    const approvalHandler: ApprovalHandler = () => 'deny'
    const llm = new FakeLlmAdapter([writeTurn(), { content: 'ok, skipped', finishReason: 'stop' }])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      policy: 'workspaceWrite',
      approvalHandler,
    })

    const result = await loop.run({ session, prompt: 'write new.txt' })

    expect(result.run.status).toBe('completed')
    await expect(access(join(workspace, 'new.txt'))).rejects.toThrow()
    expect(llm.requests[1]?.messages.at(-1)?.content).toContain('USER_DENIED')
    const state = replayEvents(await events.read(session.id))
    expect(state.toolCalls[0]?.status).toBe('denied')
  })

  it('denies side-effecting tools under the readOnly policy without asking', async () => {
    const { workspace, events, session } = await setup()
    let asked = false
    const approvalHandler: ApprovalHandler = () => {
      asked = true
      return 'allow_once'
    }
    const llm = new FakeLlmAdapter([writeTurn(), { content: 'done', finishReason: 'stop' }])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      policy: 'readOnly',
      approvalHandler,
    })

    const result = await loop.run({ session, prompt: 'write new.txt' })

    expect(result.run.status).toBe('completed')
    expect(asked).toBe(false)
    await expect(access(join(workspace, 'new.txt'))).rejects.toThrow()
    expect(llm.requests[1]?.messages.at(-1)?.content).toContain('PERMISSION_DENIED')
    const state = replayEvents(await events.read(session.id))
    expect(state.toolCalls[0]?.status).toBe('failed')
  })

  it('denies by default when no approval handler is configured', async () => {
    const { workspace, events, session } = await setup()
    const llm = new FakeLlmAdapter([writeTurn(), { content: 'done', finishReason: 'stop' }])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      policy: 'workspaceWrite',
    })

    const result = await loop.run({ session, prompt: 'write new.txt' })

    expect(result.run.status).toBe('completed')
    await expect(access(join(workspace, 'new.txt'))).rejects.toThrow()
    expect(llm.requests[1]?.messages.at(-1)?.content).toContain('USER_DENIED')
  })
})
