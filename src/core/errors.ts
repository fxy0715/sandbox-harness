import type { RunErrorInfo } from './types.js'

/** Error with a machine-readable `code` and whether a retry could succeed. */
export class HarnessError extends Error {
  readonly code: string
  readonly retryable: boolean

  constructor(code: string, message: string, options: { retryable?: boolean } = {}) {
    super(message)
    this.name = 'HarnessError'
    this.code = code
    this.retryable = options.retryable ?? false
  }
}

/** True for DOMException/AbortSignal-style aborts and errors carrying `ABORT_ERR`. */
export function isAbortError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false

  const name = 'name' in error ? (error as { name?: unknown }).name : undefined
  const code = 'code' in error ? (error as { code?: unknown }).code : undefined

  return name === 'AbortError' || code === 'ABORT_ERR'
}

/** Normalizes unknown thrown values into the serializable shape stored in `run.failed`. */
export function toRunErrorInfo(error: unknown): RunErrorInfo {
  if (error instanceof HarnessError) {
    return { code: error.code, message: error.message, retryable: error.retryable }
  }

  if (error instanceof Error) {
    return { code: 'INTERNAL_ERROR', message: error.message, retryable: false }
  }

  return { code: 'INTERNAL_ERROR', message: String(error), retryable: false }
}
