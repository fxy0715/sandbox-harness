import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import mysql from 'mysql2/promise'

const env = process.env
const host = env.SANDBOX_HARNESS_MYSQL_HOST ?? '127.0.0.1'
const port = Number(env.SANDBOX_HARNESS_MYSQL_PORT ?? 3306)
const user = env.SANDBOX_HARNESS_MYSQL_USER ?? 'root'
const password = env.SANDBOX_HARNESS_MYSQL_PASSWORD ?? ''
const database = env.SANDBOX_HARNESS_MYSQL_DATABASE ?? 'sandbox_harness'

if (!/^[A-Za-z0-9_]+$/.test(database)) {
  throw new Error('SANDBOX_HARNESS_MYSQL_DATABASE must contain only letters, digits, and underscores')
}

const root = dirname(fileURLToPath(import.meta.url))
const schema = await readFile(join(root, '..', 'db', 'mysql-schema.sql'), 'utf8')
const statements = schema
  .split(';')
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0)

const connection = await mysql.createConnection({
  host,
  port,
  user,
  password,
  connectTimeout: 5000,
  ssl: { rejectUnauthorized: false },
})

try {
  await connection.query(
    `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
  )
  await connection.query(`USE \`${database}\``)
  for (const statement of statements) {
    await connection.query(statement)
  }
  // Migrate databases created before workspace management was added.
  const [columnRows] = await connection.query(
    `SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'workspace_id'`,
    [database],
  )
  if (Number(columnRows[0].count) === 0) {
    await connection.query('ALTER TABLE sessions ADD COLUMN workspace_id CHAR(36) NULL AFTER workspace_root')
  }
  const [indexRows] = await connection.query(
    `SELECT COUNT(*) AS count FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'sessions' AND INDEX_NAME = 'idx_sessions_workspace'`,
    [database],
  )
  if (Number(indexRows[0].count) === 0) {
    await connection.query('ALTER TABLE sessions ADD INDEX idx_sessions_workspace (workspace_id, updated_at)')
  }
  const [legacyRows] = await connection.query(
    'SELECT DISTINCT workspace_root FROM sessions WHERE workspace_id IS NULL',
  )
  for (const row of legacyRows) {
    const rootPath = String(row.workspace_root)
    const [existing] = await connection.query(
      'SELECT id FROM workspaces WHERE root_path = ? LIMIT 1',
      [rootPath],
    )
    let workspaceId = existing[0]?.id
    if (!workspaceId) {
      workspaceId = randomUUID()
      const now = new Date()
      await connection.query(
        'INSERT INTO workspaces (id, name, root_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        [workspaceId, basename(rootPath) || rootPath, rootPath, now, now],
      )
    }
    await connection.query(
      'UPDATE sessions SET workspace_id = ? WHERE workspace_root = ? AND workspace_id IS NULL',
      [workspaceId, rootPath],
    )
  }
  const [rows] = await connection.query('SHOW TABLES')
  console.log(`MySQL schema ready in database "${database}":`)
  for (const row of rows) {
    console.log(`- ${Object.values(row)[0]}`)
  }
} finally {
  await connection.end()
}
