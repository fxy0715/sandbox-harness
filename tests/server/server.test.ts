import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, describe, expect, it } from 'vitest'

import { ChatService } from '../../src/chat/index.js'
import { createChatServer } from '../../src/server/app.js'

const TOKEN = 'test-token-1234567890'
const auth = { Authorization: `Bearer ${TOKEN}` }

const hasMySqlCredentials = Boolean(
  process.env['SANDBOX_HARNESS_MYSQL_USER'] && process.env['SANDBOX_HARNESS_MYSQL_PASSWORD'],
)
const describeMySql = hasMySqlCredentials ? describe : describe.skip

describe('chat server auth and health (no database)', () => {
  const chatService = new ChatService({ env: process.env })
  const { app } = createChatServer({ chatService, token: TOKEN })

  it('serves /health without a token', async () => {
    const response = await app.request('/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ ok: true })
  })

  it('rejects missing and invalid tokens with 401', async () => {
    expect((await app.request('/models')).status).toBe(401)
    const bad = await app.request('/models', { headers: { Authorization: 'Bearer wrong-token-aaaaaaaa' } })
    expect(bad.status).toBe(401)
  })

  it('accepts a bearer token via header or query (EventSource-friendly)', async () => {
    const header = await app.request('/models', { headers: auth })
    expect(header.status).toBe(200)
    const query = await app.request(`/models?token=${encodeURIComponent(TOKEN)}`)
    expect(query.status).toBe(200)
    const models = (await header.json()) as Array<{ id: string }>
    expect(models.map((model) => model.id)).toContain('fake')
  })

  it('requires sessionId for the SSE stream', async () => {
    const response = await app.request('/events', { headers: auth })
    expect(response.status).toBe(400)
  })
})

describeMySql('chat server run flow', () => {
  const chatService = new ChatService({ env: process.env })
  const { app } = createChatServer({ chatService, token: TOKEN })
  const sessionIds: string[] = []
  let workspaceRoot = ''
  let existingWorkspaceId = ''

  afterAll(async () => {
    for (const id of sessionIds) await chatService.manageSession(id, { type: 'delete' })
    if (existingWorkspaceId) await chatService.deleteWorkspace(existingWorkspaceId)
    if (workspaceRoot) await rm(workspaceRoot, { recursive: true, force: true })
    await chatService.close()
  })

  const createWorkspaceAndSession = async (name: string): Promise<{ sessionId: string; workspaceId: string }> => {
    workspaceRoot ||= await mkdtemp(join(tmpdir(), 'sandbox-harness-server-'))
    if (existingWorkspaceId) {
      // Reuse the workspace created by a previous test in this suite.
      const session = (await (
        await app.request('/sessions', {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspaceId: existingWorkspaceId, model: 'fake' }),
        })
      ).json()) as { id: string }
      sessionIds.push(session.id)
      return { sessionId: session.id, workspaceId: existingWorkspaceId }
    }
    const workspaces = (await (
      await app.request('/workspaces', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootPath: workspaceRoot, name }),
      })
    ).json()) as Array<{ id: string; rootPath: string }>
    // The list is ordered by updated_at, so parallel test files can reorder it;
    // pick the workspace created above by its root path instead of assuming index 0.
    const workspaceId = workspaces.find((workspace) => workspace.rootPath === workspaceRoot)?.id ?? ''
    existingWorkspaceId = workspaceId
    const session = (await (
      await app.request('/sessions', {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, model: 'fake' }),
      })
    ).json()) as { id: string }
    sessionIds.push(session.id)
    return { sessionId: session.id, workspaceId }
  }

  const waitFor = async (probe: () => Promise<boolean>, description: string, timeoutMs = 15_000): Promise<void> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      if (await probe()) return
      await new Promise((resolve) => setTimeout(resolve, 150))
    }
    throw new Error(`timed out waiting for ${description}`)
  }

  it('creates a workspace and session, runs the fake model and returns messages', async () => {
    const { sessionId } = await createWorkspaceAndSession('Server test')

    const runResponse = await app.request(`/sessions/${sessionId}/runs`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '你好', mode: 'ask' }),
    })
    expect(runResponse.status).toBe(202)
    const { executionId } = (await runResponse.json()) as { executionId: string }
    expect(executionId).toBeTruthy()

    const readRoles = async (): Promise<string[]> => {
      const messages = (await (
        await app.request(`/sessions/${sessionId}/messages`, { headers: auth })
      ).json()) as Array<{ role: string }>
      return messages.map((message) => message.role)
    }
    await waitFor(async () => (await readRoles()).length >= 2, 'assistant reply')
    // The default fake script may call tools; only require the reply to land after the prompt.
    const roles = await readRoles()
    expect(roles[0]).toBe('user')
    expect(roles).toContain('assistant')

    const cancel = await app.request(`/runs/${executionId}/cancel`, { method: 'POST', headers: auth })
    expect(cancel.status).toBe(404) // already finished
  }, 30_000)

  it('rejects unknown sessions and empty prompts', async () => {
    const missing = await app.request('/sessions/nope/runs', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: 'hi' }),
    })
    expect(missing.status).toBe(404)

    const empty = await app.request('/sessions/anything/runs', {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '   ' }),
    })
    expect(empty.status).toBe(400)
  })

  it('streams chat events over SSE until the run finishes', async () => {
    const { sessionId } = await createWorkspaceAndSession('SSE test')

    const stream = await app.request(`/events?sessionId=${sessionId}`, { headers: auth })
    expect(stream.status).toBe(200)
    expect(stream.headers.get('content-type')).toContain('text/event-stream')
    const reader = stream.body!.getReader()
    const decoder = new TextDecoder()

    // The ready frame must arrive before any run events.
    const ready = await reader.read()
    expect(decoder.decode(ready.value!)).toContain('event: ready')

    const runResponse = await app.request(`/sessions/${sessionId}/runs`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: '只回复 OK，不要调用工具', mode: 'ask' }),
    })
    expect(runResponse.status).toBe(202)

    let frames = ''
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      const chunk = await reader.read()
      if (chunk.done) break
      frames += decoder.decode(chunk.value, { stream: true })
      if (frames.includes('run_finished')) break
    }
    expect(frames).toContain('text_delta')
    expect(frames).toContain('run_finished')
    await reader.cancel()
  }, 30_000)
})
