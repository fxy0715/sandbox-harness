/** Structured fields attached to a log line; redacted recursively before serialization. */
export type LogFields = Record<string, unknown>

/** Minimal logger interface used by the loop and adapters (JSON lines in production). */
export interface Logger {
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
  error(event: string, fields?: LogFields): void
}

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]'],
  [/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  [/\btok_[\w-]+/gi, '[REDACTED]'],
]

function isSensitiveKey(key: string): boolean {
  const normalized = key.replace(/[-_]/g, '').toLowerCase()
  if (/(apikey|authorization|password|secret)/.test(normalized)) return true
  if (normalized === 'token') return true
  return /(accesstoken|refreshtoken|idtoken|authtoken|sessiontoken|usertoken)$/.test(normalized)
}

function redactString(input: string): string {
  let output = input
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement)
  }
  return output
}

/**
 * Recursively redacts sensitive object keys (apiKey / authorization / password /
 * secret / token…) and well-known secret patterns in strings (`Bearer …`,
 * `sk-…`, `tok_…`). Cycles become `'[Circular]'`. Shared by logs, approval
 * previews, tool cards and session titles, so adding a pattern here covers all
 * of them.
 */
export function redactSensitive(value: unknown, seen = new WeakSet<object>()): unknown {
  if (typeof value === 'string') return redactString(value)
  if (Array.isArray(value)) return value.map((item) => redactSensitive(item, seen))
  if (value && typeof value === 'object') {
    if (seen.has(value)) return '[Circular]'
    seen.add(value)
    const result: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      result[key] = isSensitiveKey(key) ? '[REDACTED]' : redactSensitive(item, seen)
    }
    return result
  }
  return value
}

/** Redacted JSON preview truncated to `maxLength` characters (with `...`). */
export function summarizeValue(value: unknown, maxLength = 300): string {
  let text: string
  try {
    text = JSON.stringify(redactSensitive(value)) ?? String(value)
  } catch {
    text = String(value)
  }
  return text.length > maxLength ? `${text.slice(0, Math.max(0, maxLength - 3))}...` : text
}

/** Sink/clock overrides for `createJsonLogger` (tests capture lines through `write`). */
export interface JsonLoggerOptions {
  write?: (line: string) => void
  now?: () => string
}

/** JSON-lines logger; writes redacted records to stderr (or the given writer) one per line. */
export function createJsonLogger(options: JsonLoggerOptions = {}): Logger {
  const write = options.write ?? ((line: string) => process.stderr.write(`${line}\n`))
  const now = options.now ?? (() => new Date().toISOString())

  const emit = (level: 'info' | 'warn' | 'error', event: string, fields?: LogFields): void => {
    const redacted = fields ? (redactSensitive(fields) as LogFields) : {}
    write(JSON.stringify({ ...redacted, time: now(), level, event }))
  }

  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
  }
}
