import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'

import { AgentLoop, SessionService } from '../../src/core/index.js'
import { FakeLlmAdapter } from '../../src/llm/index.js'
import { loadMySqlConfig, MySqlEventStore, replayEvents } from '../../src/session/index.js'
import { createBuiltInToolRegistry } from '../../src/tools/index.js'

const hasMySqlCredentials = Boolean(
  process.env['SANDBOX_HARNESS_MYSQL_USER'] && process.env['SANDBOX_HARNESS_MYSQL_PASSWORD'],
)
const describeMySql = hasMySqlCredentials ? describe : describe.skip

describeMySql('MySqlEventStore integration', () => {
  const store = new MySqlEventStore(loadMySqlConfig(process.env))
  const createdSessionIds: string[] = []

  afterAll(async () => {
    for (const sessionId of createdSessionIds) {
      await store.deleteSession(sessionId)
    }
    await store.close()
  })

  it('persists sessions, events and message projections and supports replay', async () => {
    const sessionId = randomUUID()
    createdSessionIds.push(sessionId)
    const events = store
    const session = await new SessionService(events).create({
      id: sessionId,
      title: 'MySQL integration test',
      workspaceRoot: process.cwd(),
      defaultModel: 'fake',
    })
    const llm = new FakeLlmAdapter([
      {
        toolCalls: [{ id: 'call-1', name: 'read_file', arguments: { path: 'README.md' } }],
        finishReason: 'tool_calls',
      },
      { content: 'MySQL chat reply', finishReason: 'stop' },
    ])
    const loop = new AgentLoop({
      llm,
      tools: createBuiltInToolRegistry(),
      events,
      policy: 'readOnly',
    })

    const result = await loop.run({ session, prompt: 'hello mysql' })

    expect(result.run.status).toBe('completed')
    const storedEvents = await events.read(sessionId)
    expect(storedEvents.map((event) => event.seq)).toEqual(
      Array.from({ length: storedEvents.length }, (_, index) => index + 1),
    )
    expect(replayEvents(storedEvents).runs[0]?.status).toBe('completed')

    const sessions = await events.listSessions(200)
    expect(sessions.some((item) => item.id === sessionId)).toBe(true)

    expect((await store.firstUserPrompts([sessionId])).get(sessionId)).toBe('hello mysql')
    const messages = await events.listMessages(sessionId)
    // firstUserPrompts reads JSON_EXTRACT(content, '$[0].text'); lock the stored shape.
    expect(messages[0]?.content).toEqual([{ type: 'text', text: 'hello mysql' }])
    expect(messages.map((message) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
    ])
    expect(messages.at(-1)?.content).toEqual([{ type: 'text', text: 'MySQL chat reply' }])

    await events.updateSessionModel(sessionId, 'GLM-5.3-Flash')
    expect((await events.getSession(sessionId))?.defaultModel).toBe('GLM-5.3-Flash')

    await events.deleteSession(sessionId)
    createdSessionIds.pop()
    expect(await events.listMessages(sessionId)).toEqual([])
    expect(await events.read(sessionId)).toEqual([])
  })

  it('manages workspaces and filters or cascades their sessions', async () => {
    const rootPath = await mkdtemp(join(tmpdir(), 'sandbox-harness-workspace-'))
    try {
      const workspace = await store.createWorkspace({ name: 'Test workspace', rootPath })
      await store.renameWorkspace(workspace.id, 'Renamed workspace')
      expect(await store.getWorkspace(workspace.id)).toMatchObject({
        name: 'Renamed workspace',
        rootPath,
      })
      expect(await store.findWorkspaceByRoot(rootPath)).toMatchObject({ id: workspace.id })

      const session = await new SessionService(store).create({
        id: randomUUID(),
        workspaceId: workspace.id,
        workspaceRoot: rootPath,
        defaultModel: 'fake',
      })
      expect((await store.listSessionsByWorkspace(workspace.id)).map((item) => item.id)).toEqual([
        session.id,
      ])
      expect((await store.listWorkspaces()).find((item) => item.id === workspace.id)?.sessionCount).toBe(1)

      expect(await store.listChatSessions(workspace.id)).toMatchObject([
        { id: session.id, pinned: false, archived: false, customTitle: null },
      ])
      await store.setSessionPreference(session.id, 'pinned', true)
      await store.setSessionPreference(session.id, 'custom_title', 'New name')
      await store.setSessionPreference(session.id, 'archived', true)
      expect(await store.listChatSessions(workspace.id)).toMatchObject([
        { id: session.id, pinned: true, archived: true, customTitle: 'New name' },
      ])
      await store.setSessionPreference(session.id, 'archived', false)
      await store.setSessionPreference(session.id, 'pinned', false)
      expect(await store.listChatSessions(workspace.id)).toMatchObject([
        { pinned: false, archived: false, customTitle: 'New name' },
      ])

      const other = await store.createWorkspace({ name: 'Other', rootPath: join(rootPath, 'other') })
      try {
        await expect(store.updateWorkspace(workspace.id, 'Duplicate', other.rootPath)).rejects.toThrow()
        expect((await store.getWorkspace(workspace.id))?.name).toBe('Renamed workspace')
        expect((await store.getSession(session.id))?.workspaceRoot).toBe(rootPath)
        const next = join(rootPath, 'new')
        await store.updateWorkspace(workspace.id, 'Edited workspace', next)
        expect(await store.getWorkspace(workspace.id)).toMatchObject({ name: 'Edited workspace', rootPath: next })
        expect((await store.getSession(session.id))?.workspaceRoot).toBe(next)
        expect((await store.read(session.id))[0]?.type).toBe('session.created')
      } finally {
        await store.deleteWorkspace(other.id)
      }

      await store.deleteWorkspace(workspace.id)
      expect(await store.getWorkspace(workspace.id)).toBeNull()
      expect(await store.getSession(session.id)).toBeNull()
      expect(await store.listMessages(session.id)).toEqual([])
    } finally {
      await rm(rootPath, { recursive: true, force: true })
    }
  })
})
