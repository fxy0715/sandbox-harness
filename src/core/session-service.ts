import { randomUUID } from 'node:crypto'

import type { EventStore } from './ports.js'
import type { Session } from './types.js'

export interface CreateSessionInput {
  workspaceRoot: string
  workspaceId?: string
  title?: string
  defaultModel?: string
  id?: string
}

export interface SessionServiceOptions {
  idFactory?: () => string
  now?: () => string
}

export class SessionService {
  private readonly idFactory: () => string
  private readonly now: () => string

  constructor(
    private readonly events: EventStore,
    options: SessionServiceOptions = {},
  ) {
    this.idFactory = options.idFactory ?? randomUUID
    this.now = options.now ?? (() => new Date().toISOString())
  }

  async create(input: CreateSessionInput): Promise<Session> {
    const timestamp = this.now()
    const session: Session = {
      id: input.id ?? this.idFactory(),
      title: input.title ?? 'New session',
      workspaceRoot: input.workspaceRoot,
      ...(input.workspaceId !== undefined ? { workspaceId: input.workspaceId } : {}),
      createdAt: timestamp,
      updatedAt: timestamp,
      defaultModel: input.defaultModel ?? 'fake',
    }

    await this.events.append({
      id: this.idFactory(),
      sessionId: session.id,
      schemaVersion: 1,
      type: 'session.created',
      payload: session,
      createdAt: timestamp,
    })

    return session
  }
}
