import { randomUUID, timingSafeEqual } from 'node:crypto'

import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { streamSSE, type SSEStreamingApi } from 'hono/streaming'

import { ApprovalGate, ChatError, type ChatService, type DesktopChatEvent } from '../chat/index.js'

const HEARTBEAT_MS = 25_000

// API path prefixes guarded by the bearer token; static UI assets stay public
// because the token never lives in the HTML shell, only in localStorage.
const API_PREFIXES = ['/workspaces', '/sessions', '/runs', '/models', '/events']

interface RunningExecution {
  sessionId: string
  controller: AbortController
  gate: ApprovalGate
}

export interface ChatServerOptions {
  chatService: ChatService
  /** Bearer token required by every route except GET /health. */
  token: string
}

export interface ChatServerApp {
  app: Hono
  /** Close all SSE streams and abort running executions. */
  shutdown(): void
}

type Subscriber = (message: { executionId: string; event: DesktopChatEvent }) => void

async function readJsonObject(context: { req: { json(): Promise<unknown> } }): Promise<Record<string, unknown>> {
  try {
    const parsed = await context.req.json()
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/**
 * Builds the Hono app: bearer-token guarded JSON API, per-session SSE fan-out
 * and an in-memory registry of running executions. HTTP is only an adapter —
 * all business rules live in ChatService; errors thrown there become
 * `{ error }` JSON (404 for "not found"-style messages, 400 otherwise).
 */
export function createChatServer(options: ChatServerOptions): ChatServerApp {
  const { chatService, token } = options
  const app = new Hono()
  const subscribers = new Map<string, Set<Subscriber>>()
  const executions = new Map<string, RunningExecution>()
  const streams = new Set<SSEStreamingApi>()

  const authorized = (request: Request, queryToken: string | undefined): boolean => {
    // The token may arrive as an Authorization header (API clients) or as
    // `?token=` because EventSource cannot set headers. Compare in constant time.
    const header = request.headers.get('authorization') ?? ''
    const provided = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : queryToken
    if (typeof provided !== 'string' || provided.length !== token.length) return false
    return timingSafeEqual(Buffer.from(provided), Buffer.from(token))
  }

  app.use('*', async (context, next) => {
    const path = context.req.path
    if (path === '/health' || !API_PREFIXES.some((prefix) => path.startsWith(prefix))) return next()
    const queryToken = context.req.query('token')
    if (!authorized(context.req.raw, queryToken)) {
      return context.json({ error: 'unauthorized' }, 401)
    }
    return next()
  })

  app.get('/health', (context) => context.json({ ok: true }))

  app.get('/events', (context) => {
    const sessionId = context.req.query('sessionId')?.trim() ?? ''
    if (!sessionId) return context.json({ error: 'sessionId is required' }, 400)
    return streamSSE(context, async (stream) => {
      // One subscriber per open SSE connection; events are filtered by
      // sessionId and wrapped with the executionId that produced them so a
      // client can ignore frames from an older run.
      streams.add(stream)
      const subscriber: Subscriber = (message) => {
        void stream.writeSSE({ event: 'chat', data: JSON.stringify(message) })
      }
      let set = subscribers.get(sessionId)
      if (!set) {
        set = new Set()
        subscribers.set(sessionId, set)
      }
      set.add(subscriber)
      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: 'ping', data: '' }).catch(() => undefined)
      }, HEARTBEAT_MS)
      try {
        await stream.writeSSE({ event: 'ready', data: sessionId })
        // streamSSE resolves this callback when the client disconnects.
        await new Promise<void>((resolve) => {
          stream.onAbort(resolve)
        })
      } finally {
        clearInterval(heartbeat)
        set.delete(subscriber)
        if (set.size === 0) subscribers.delete(sessionId)
        streams.delete(stream)
      }
    })
  })

  app.onError((error, context) => {
    // ChatError carries a stable code: not_found → 404, every other service
    // error (validation, conflict, unsupported model, run failure) → 400.
    const status = error instanceof ChatError && error.code === 'not_found' ? 404 : 400
    return context.json({ error: error.message }, status as 400 | 404)
  })

  app.post('/workspaces', async (context) => {
    const body = await readJsonObject(context)
    const rootPath = typeof body.rootPath === 'string' ? body.rootPath : ''
    if (!rootPath) return context.json({ error: 'rootPath is required' }, 400)
    const name = typeof body.name === 'string' ? body.name : undefined
    return context.json(await chatService.addWorkspace(rootPath, name))
  })

  app.get('/workspaces', async (context) => context.json(await chatService.listWorkspaces()))

  app.delete('/workspaces/:id', async (context) =>
    context.json(await chatService.deleteWorkspace(context.req.param('id'))),
  )

  app.get('/models', (context) => context.json(chatService.listModels()))

  app.get('/sessions', async (context) => {
    const workspaceId = context.req.query('workspaceId')
    return context.json(await chatService.listSessions(workspaceId || undefined))
  })

  app.post('/sessions', async (context) => {
    const body = await readJsonObject(context)
    return context.json(
      await chatService.createSession({
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        ...(typeof body.workspaceId === 'string' && body.workspaceId.length > 0
          ? { workspaceId: body.workspaceId }
          : {}),
        ...(typeof body.model === 'string' ? { model: body.model } : {}),
      }),
    )
  })

  app.get('/sessions/:id/messages', async (context) =>
    context.json(await chatService.listMessages(context.req.param('id'))),
  )

  app.post('/sessions/:id/model', async (context) => {
    const body = await readJsonObject(context)
    const model = typeof body.model === 'string' ? body.model : ''
    if (!model) return context.json({ error: 'model is required' }, 400)
    return context.json(await chatService.setSessionModel(context.req.param('id'), model))
  })

  app.post('/sessions/:id/actions', async (context) => {
    const body = await readJsonObject(context)
    const action = body as Parameters<ChatService['manageSession']>[1]
    if (!action || typeof action !== 'object' || !('type' in action)) {
      return context.json({ error: 'action is required' }, 400)
    }
    await chatService.manageSession(context.req.param('id'), action)
    return context.json({ ok: true })
  })

  const broadcast = (sessionId: string, message: { executionId: string; event: DesktopChatEvent }): void => {
    for (const subscriber of subscribers.get(sessionId) ?? []) subscriber(message)
  }

  app.post('/sessions/:id/runs', async (context) => {
    const sessionId = context.req.param('id')
    const body = await readJsonObject(context)
    const prompt = typeof body.prompt === 'string' ? body.prompt : ''
    const mode = typeof body.mode === 'string' ? body.mode : 'ask'
    if (!prompt.trim()) return context.json({ error: 'prompt is required' }, 400)
    if (mode !== 'ask' && mode !== 'assist' && mode !== 'full') {
      return context.json({ error: '未知审批模式' }, 400)
    }
    // Validate the session exists before accepting the run.
    await chatService.sessionForApproval(sessionId)

    const executionId = randomUUID()
    const controller = new AbortController()
    const gate = new ApprovalGate((request) =>
      broadcast(sessionId, { executionId, event: { type: 'approval', sessionId, request } }),
    )
    executions.set(executionId, { sessionId, controller, gate })

    const finish = (status: string, errorCode?: string): void => {
      // Always remove the execution and emit exactly one terminal event;
      // running the loop continues in the background after the 202 response.
      executions.delete(executionId)
      broadcast(sessionId, {
        executionId,
        event: { type: 'run_finished', sessionId, status, ...(errorCode ? { errorCode } : {}) },
      })
    }

    void chatService
      .sendMessage(
        sessionId,
        prompt,
        gate,
        (event) => broadcast(sessionId, { executionId, event }),
        controller.signal,
        mode,
      )
      .then(() => finish('completed'))
      .catch((error: unknown) => {
        if (controller.signal.aborted) {
          finish('cancelled')
          return
        }
        const code = error instanceof Error ? (error.message.split(':')[0] ?? 'RUN_FAILED') : 'RUN_FAILED'
        finish('failed', code)
      })

    return context.json({ executionId }, 202)
  })

  app.post('/runs/:id/cancel', (context) => {
    const execution = executions.get(context.req.param('id'))
    if (!execution) return context.json({ error: '运行不存在或已结束' }, 404)
    // Abort the loop and deny any pending approval so it unblocks immediately.
    execution.controller.abort()
    execution.gate.deny()
    return context.json({ ok: true })
  })

  app.post('/runs/:id/approvals', async (context) => {
    const execution = executions.get(context.req.param('id'))
    if (!execution) return context.json({ error: '审批已失效' }, 404)
    const body = await readJsonObject(context)
    // The gate only accepts the currently pending request id; stale/unknown ids throw.
    execution.gate.decide(body.id, body.decision)
    return context.json({ ok: true })
  })

  // Static chat UI (built by pnpm build:web into dist/web) with an SPA fallback.
  app.use('*', serveStatic({ root: 'dist/web' }))
  app.get('*', serveStatic({ root: 'dist/web', rewriteRequestPath: () => '/index.html' }))

  return {
    app,
    shutdown(): void {
      for (const execution of executions.values()) {
        execution.controller.abort()
        execution.gate.deny()
      }
      executions.clear()
      for (const stream of streams) stream.close().catch(() => undefined)
      streams.clear()
      subscribers.clear()
    },
  }
}
