import { randomBytes } from 'node:crypto'

import { serve } from '@hono/node-server'

import { ChatService } from '../chat/index.js'
import { createChatServer, type ChatServerApp } from './app.js'

export interface StartedChatServer {
  /** Always 127.0.0.1 — the server never binds external interfaces. */
  hostname: '127.0.0.1'
  port: number
  /** Bearer token for all routes; printed once to the operator. */
  token: string
  stop(): Promise<void>
}

const DEFAULT_PORT = 8787

/** Port from `SANDBOX_HARNESS_SERVER_PORT`, falling back to 8787 when missing or invalid. */
export function resolveServerPort(env: NodeJS.ProcessEnv): number {
  const raw = env['SANDBOX_HARNESS_SERVER_PORT']?.trim()
  const parsed = raw ? Number(raw) : DEFAULT_PORT
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : DEFAULT_PORT
}

/**
 * Starts the chat server bound to 127.0.0.1 only. A fresh random bearer token is
 * generated per start and printed once to the operator; it is never persisted.
 */
export function startChatServer(env: NodeJS.ProcessEnv = process.env): StartedChatServer {
  const chatService = new ChatService({ env })
  const token = randomBytes(32).toString('base64url')
  const server: ChatServerApp = createChatServer({ chatService, token })
  const hostname = '127.0.0.1' as const
  const port = resolveServerPort(env)

  const http = serve({ fetch: server.app.fetch, hostname, port }, (info) => {
    console.log(`sandbox-harness chat server listening on http://${hostname}:${info.port}`)
    console.log(`auth token: ${token}`)
  })

  return {
    hostname,
    port,
    token,
    async stop(): Promise<void> {
      server.shutdown()
      await chatService.close()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    },
  }
}
