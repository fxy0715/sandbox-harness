import { randomUUID } from 'node:crypto'
import { createPool, type Pool, type RowDataPacket } from 'mysql2/promise'

import type { EventStore, NewHarnessEvent } from '../core/ports.js'
import type { HarnessEvent, Message, MessagePart, Session, Workspace } from '../core/types.js'

/** Connection settings, normally resolved from `SANDBOX_HARNESS_MYSQL_*`. */
export interface MySqlConfig {
  host: string
  port: number
  user: string
  password: string
  database: string
}

/** Persisted `messages` row: the core Message fields plus its session and event seq. */
export interface StoredMessage extends Message {
  sessionId: string
  seq: number
}

/**
 * Reads MySQL connection settings from the environment. Defaults to
 * `127.0.0.1:3306`, user `root`, database `sandbox_harness`; rejects a database
 * name that is not a plain identifier and a non-numeric port.
 */
export function loadMySqlConfig(env: NodeJS.ProcessEnv = process.env): MySqlConfig {
  const database = env['SANDBOX_HARNESS_MYSQL_DATABASE'] ?? 'sandbox_harness'
  if (!/^[A-Za-z0-9_]+$/.test(database)) {
    throw new Error('SANDBOX_HARNESS_MYSQL_DATABASE must contain only letters, digits, and underscores')
  }

  const portRaw = env['SANDBOX_HARNESS_MYSQL_PORT']
  const port = portRaw === undefined ? 3306 : Number(portRaw)
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error('SANDBOX_HARNESS_MYSQL_PORT must be a valid port number')
  }

  return {
    host: env['SANDBOX_HARNESS_MYSQL_HOST'] ?? '127.0.0.1',
    port,
    user: env['SANDBOX_HARNESS_MYSQL_USER'] ?? 'root',
    password: env['SANDBOX_HARNESS_MYSQL_PASSWORD'] ?? '',
    database,
  }
}

/**
 * EventStore backed by MySQL plus workspace/session/message projections.
 *
 * `append` keeps `events`, `sessions` and `messages` consistent inside one
 * transaction; the last event of a session is locked (`FOR UPDATE`) while the
 * next `seq` is allocated, so concurrent appends to the same session serialize
 * on that row and `(session_id, seq)` stays unique. Reads are ordered by `seq`,
 * matching what JSONL replay produces.
 */
export class MySqlEventStore implements EventStore {
  private readonly pool: Pool

  constructor(config: MySqlConfig) {
    this.pool = createPool({
      ...config,
      waitForConnections: true,
      connectionLimit: 5,
      charset: 'utf8mb4',
      connectTimeout: 5000,
      // caching_sha2_password requires TLS (or an RSA public key exchange) when the
      // server-side credential cache is cold; local MySQL ships a self-signed cert.
      ssl: { rejectUnauthorized: false },
    })
  }

  /**
   * Appends one event and updates projections atomically:
   * - `session.created` upserts the session row,
   * - `message.appended` inserts into `messages`,
   * - every event advances `sessions.updated_at`.
   */
  async append(event: NewHarnessEvent): Promise<HarnessEvent> {
    const connection = await this.pool.getConnection()

    try {
      await connection.beginTransaction()
      const [lastRows] = await connection.query<RowDataPacket[]>(
        'SELECT seq FROM events WHERE session_id = ? ORDER BY seq DESC LIMIT 1 FOR UPDATE',
        [event.sessionId],
      )
      const seq = Number(lastRows[0]?.['seq'] ?? 0) + 1
      const stored: HarnessEvent = { ...event, seq }
      const createdAt = new Date(stored.createdAt)

      if (stored.type === 'session.created') {
        const session = stored.payload as Session
        await connection.query(
          `INSERT INTO sessions (id, title, workspace_root, workspace_id, default_model, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             title = VALUES(title),
             workspace_root = VALUES(workspace_root),
             workspace_id = VALUES(workspace_id),
             default_model = VALUES(default_model),
             updated_at = VALUES(updated_at)`,
          [
            session.id,
            session.title,
            session.workspaceRoot,
            session.workspaceId ?? null,
            session.defaultModel,
            new Date(session.createdAt),
            new Date(session.updatedAt),
          ],
        )
      }

      await connection.query(
        `INSERT INTO events (id, session_id, run_id, seq, schema_version, type, payload, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          stored.id,
          stored.sessionId,
          stored.runId ?? null,
          stored.seq,
          stored.schemaVersion,
          stored.type,
          JSON.stringify(stored.payload),
          createdAt,
        ],
      )

      if (stored.type === 'message.appended') {
        const message = stored.payload as Message
        await connection.query(
          `INSERT INTO messages (id, session_id, run_id, seq, role, content, meta, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            message.id,
            stored.sessionId,
            message.runId,
            stored.seq,
            message.role,
            JSON.stringify(message.content),
            message.meta !== undefined ? JSON.stringify(message.meta) : null,
            new Date(message.createdAt),
          ],
        )
      }

      await connection.query('UPDATE sessions SET updated_at = ? WHERE id = ?', [createdAt, stored.sessionId])
      await connection.commit()
      return stored
    } catch (error) {
      await connection.rollback().catch(() => undefined)
      throw error
    } finally {
      connection.release()
    }
  }

  /** Reads a session's events in seq order; `toolsOnly` keeps just tool/approval events for tool cards. */
  async read(sessionId: string, toolsOnly = false): Promise<HarnessEvent[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, session_id, run_id, seq, schema_version, type, payload, created_at
       FROM events WHERE session_id = ?
       ${toolsOnly ? "AND type IN ('tool.requested','tool.started','approval.requested','approval.resolved','tool.completed')" : ''}
       ORDER BY seq ASC`,
      [sessionId],
    )

    return rows.map((row) => ({
      id: String(row['id']),
      sessionId: String(row['session_id']),
      ...(row['run_id'] != null ? { runId: String(row['run_id']) } : {}),
      seq: Number(row['seq']),
      schemaVersion: Number(row['schema_version']),
      type: String(row['type']) as HarnessEvent['type'],
      payload: parseJson<unknown>(row['payload']),
      createdAt: toIso(row['created_at']),
    }))
  }

  async listSessions(limit = 50): Promise<Session[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)))
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, title, workspace_root, workspace_id, default_model, created_at, updated_at
       FROM sessions ORDER BY updated_at DESC, created_at DESC LIMIT ${safeLimit}`,
    )

    return rows.map(mapSessionRow)
  }

  async listSessionsByWorkspace(workspaceId: string, limit = 50): Promise<Session[]> {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)))
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, title, workspace_root, workspace_id, default_model, created_at, updated_at
       FROM sessions WHERE workspace_id = ? ORDER BY updated_at DESC, created_at DESC LIMIT ${safeLimit}`,
      [workspaceId],
    )

    return rows.map(mapSessionRow)
  }

  async getSession(id: string): Promise<Session | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, title, workspace_root, workspace_id, default_model, created_at, updated_at
       FROM sessions WHERE id = ? LIMIT 1`,
      [id],
    )
    const row = rows[0]
    if (!row) return null
    return mapSessionRow(row)
  }

  /**
   * First user-message text per session (up to 512 chars), used for title
   * generation. Reads `JSON_EXTRACT(content, '$[0].text')`, so it assumes the
   * persisted content is a MessagePart array whose first element is text.
   */
  async firstUserPrompts(sessionIds: string[]): Promise<Map<string, string>> {
    if (!sessionIds.length) return new Map()
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT s.id, (
         SELECT LEFT(JSON_UNQUOTE(JSON_EXTRACT(m.content, '$[0].text')), 512)
         FROM messages m WHERE m.session_id = s.id AND m.role = 'user'
         ORDER BY m.seq LIMIT 1
       ) AS prompt FROM sessions s WHERE s.id IN (?)`,
      [sessionIds],
    )
    return new Map(rows.map((row) => [String(row['id']), String(row['prompt'] ?? '')]))
  }

  async listMessages(sessionId: string): Promise<StoredMessage[]> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT id, session_id, run_id, seq, role, content, meta, created_at
       FROM messages WHERE session_id = ? ORDER BY seq ASC`,
      [sessionId],
    )

    return rows.map((row) => ({
      id: String(row['id']),
      sessionId: String(row['session_id']),
      runId: String(row['run_id'] ?? ''),
      seq: Number(row['seq']),
      role: String(row['role']) as Message['role'],
      content: parseJson<MessagePart[]>(row['content']),
      ...(row['meta'] != null ? { meta: parseJson<Record<string, unknown>>(row['meta']) } : {}),
      createdAt: toIso(row['created_at']),
    }))
  }

  async close(): Promise<void> {
    await this.pool.end()
  }

  /** Sessions joined with preferences for the chat list (newest first, pinned ordering is client-side). */
  async listChatSessions(workspaceId?: string) {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT s.*, p.custom_title, p.pinned, p.archived
       FROM sessions s LEFT JOIN session_preferences p ON p.session_id = s.id
       ${workspaceId ? 'WHERE s.workspace_id = ?' : ''}
       ORDER BY s.updated_at DESC, s.created_at DESC`,
      workspaceId ? [workspaceId] : [],
    )
    return rows.map((row) => ({
      ...mapSessionRow(row),
      customTitle: row['custom_title'] == null ? null : String(row['custom_title']),
      pinned: Boolean(row['pinned']),
      archived: Boolean(row['archived']),
    }))
  }

  /** Upserts one preference column; `field` is limited to the three literal names by its type. */
  async setSessionPreference(
    sessionId: string,
    field: 'custom_title' | 'pinned' | 'archived',
    value: string | boolean,
  ): Promise<void> {
    await this.pool.query(
      'INSERT INTO session_preferences (session_id, ??) VALUES (?, ?) ON DUPLICATE KEY UPDATE ?? = ?',
      [field, sessionId, value, field, value],
    )
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.pool.query('DELETE FROM sessions WHERE id = ?', [sessionId])
  }

  async updateSessionModel(sessionId: string, model: string): Promise<void> {
    await this.pool.query('UPDATE sessions SET default_model = ?, updated_at = ? WHERE id = ?', [
      model.slice(0, 128),
      new Date(),
      sessionId,
    ])
  }

  async listWorkspaces(): Promise<Array<Workspace & { sessionCount: number }>> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      `SELECT w.id, w.name, w.root_path, w.created_at, w.updated_at,
              (SELECT COUNT(*) FROM sessions s WHERE s.workspace_id = w.id) AS session_count
       FROM workspaces w ORDER BY w.updated_at DESC, w.created_at DESC`,
    )
    return rows.map((row) => ({
      ...mapWorkspaceRow(row),
      sessionCount: Number(row['session_count'] ?? 0),
    }))
  }

  async getWorkspace(id: string): Promise<Workspace | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, name, root_path, created_at, updated_at FROM workspaces WHERE id = ? LIMIT 1',
      [id],
    )
    const row = rows[0]
    return row ? mapWorkspaceRow(row) : null
  }

  async findWorkspaceByRoot(rootPath: string): Promise<Workspace | null> {
    const [rows] = await this.pool.query<RowDataPacket[]>(
      'SELECT id, name, root_path, created_at, updated_at FROM workspaces WHERE root_path = ? LIMIT 1',
      [rootPath],
    )
    const row = rows[0]
    return row ? mapWorkspaceRow(row) : null
  }

  async createWorkspace(input: { name: string; rootPath: string }): Promise<Workspace> {
    const id = randomUUID()
    const timestamp = new Date()
    await this.pool.query(
      'INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [id, input.name, input.rootPath, timestamp, timestamp],
    )
    return {
      id,
      name: input.name,
      rootPath: input.rootPath,
      createdAt: timestamp.toISOString(),
      updatedAt: timestamp.toISOString(),
    }
  }

  async renameWorkspace(id: string, name: string): Promise<void> {
    await this.pool.query('UPDATE workspaces SET name = ?, updated_at = ? WHERE id = ?', [name, new Date(), id])
  }

  /**
   * Transactional rename / directory move: locks the target row, rejects a
   * collision with another workspace on the same root path, and updates
   * `sessions.workspace_root` for the workspace's existing sessions.
   */
  async updateWorkspace(id: string, name: string, rootPath: string): Promise<void> {
    const connection = await this.pool.getConnection()
    try {
      await connection.beginTransaction()
      const [rows] = await connection.query<RowDataPacket[]>(
        'SELECT id FROM workspaces WHERE id = ? OR root_path = ? FOR UPDATE',
        [id, rootPath],
      )
      if (!rows.some((row) => row['id'] === id)) throw new Error('工作区不存在')
      if (rows.length > 1) throw new Error('该目录已被其他工作区使用')
      await connection.query('UPDATE workspaces SET name = ?, root_path = ?, updated_at = ? WHERE id = ?', [
        name,
        rootPath,
        new Date(),
        id,
      ])
      await connection.query('UPDATE sessions SET workspace_root = ? WHERE workspace_id = ?', [rootPath, id])
      await connection.commit()
    } catch (error) {
      await connection.rollback()
      throw error
    } finally {
      connection.release()
    }
  }

  /**
   * Transactional delete: removes the workspace's sessions (and cascaded
   * events/messages via foreign keys) plus legacy sessions without a
   * workspace_id that share the root path. Local files are never touched.
   */
  async deleteWorkspace(id: string): Promise<void> {
    const connection = await this.pool.getConnection()
    try {
      await connection.beginTransaction()
      const [rows] = await connection.query<RowDataPacket[]>(
        'SELECT root_path FROM workspaces WHERE id = ? FOR UPDATE',
        [id],
      )
      const row = rows[0]
      if (!row) {
        await connection.rollback()
        return
      }
      const rootPath = String(row['root_path'])
      await connection.query(
        'DELETE FROM sessions WHERE workspace_id = ? OR (workspace_id IS NULL AND workspace_root = ?)',
        [id, rootPath],
      )
      await connection.query('DELETE FROM workspaces WHERE id = ?', [id])
      await connection.commit()
    } catch (error) {
      await connection.rollback().catch(() => undefined)
      throw error
    } finally {
      connection.release()
    }
  }
}

function mapSessionRow(row: RowDataPacket): Session {
  return {
    id: String(row['id']),
    title: String(row['title']),
    workspaceRoot: String(row['workspace_root']),
    ...(row['workspace_id'] != null ? { workspaceId: String(row['workspace_id']) } : {}),
    defaultModel: String(row['default_model']),
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
  }
}

function mapWorkspaceRow(row: RowDataPacket): Workspace {
  return {
    id: String(row['id']),
    name: String(row['name']),
    rootPath: String(row['root_path']),
    createdAt: toIso(row['created_at']),
    updatedAt: toIso(row['updated_at']),
  }
}

function parseJson<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T
}

function toIso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString()
}
