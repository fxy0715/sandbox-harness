import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import mysql from 'mysql2/promise'

/** Throwaway database used only by integration tests (never the app's database). */
export const TEST_DATABASE = 'sandbox_harness_test'

function hasCredentials(): boolean {
  return Boolean(process.env['SANDBOX_HARNESS_MYSQL_USER'] && process.env['SANDBOX_HARNESS_MYSQL_PASSWORD'])
}

function connectionOptions() {
  const env = process.env
  return {
    host: env['SANDBOX_HARNESS_MYSQL_HOST'] ?? '127.0.0.1',
    port: Number(env['SANDBOX_HARNESS_MYSQL_PORT'] ?? 3306),
    user: env['SANDBOX_HARNESS_MYSQL_USER'] ?? '',
    password: env['SANDBOX_HARNESS_MYSQL_PASSWORD'] ?? '',
    connectTimeout: 5000,
    ssl: { rejectUnauthorized: false },
  }
}

/**
 * Prepares an isolated database for the integration tests: drops and recreates
 * `sandbox_harness_test`, then applies db/mysql-schema.sql. Skipped when MySQL
 * credentials are absent (CI without a database). The application database
 * configured through SANDBOX_HARNESS_MYSQL_DATABASE is never touched.
 */
export async function setup(): Promise<void> {
  if (!hasCredentials()) return
  const connection = await mysql.createConnection(connectionOptions())
  try {
    await connection.query(`DROP DATABASE IF EXISTS \`${TEST_DATABASE}\``)
    await connection.query(`CREATE DATABASE \`${TEST_DATABASE}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`)
    await connection.query(`USE \`${TEST_DATABASE}\``)
    const schema = await readFile(fileURLToPath(new URL('../db/mysql-schema.sql', import.meta.url)), 'utf8')
    for (const statement of schema
      .split(';')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)) {
      await connection.query(statement)
    }
  } finally {
    await connection.end()
  }
}

/** Drops the throwaway test database so no test data is left behind. */
export async function teardown(): Promise<void> {
  if (!hasCredentials()) return
  try {
    const connection = await mysql.createConnection(connectionOptions())
    try {
      await connection.query(`DROP DATABASE IF EXISTS \`${TEST_DATABASE}\``)
    } finally {
      await connection.end()
    }
  } catch {
    // Best effort: a failed cleanup must not fail the test run.
  }
}
