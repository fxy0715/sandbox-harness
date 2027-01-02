import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'

/** Error raised when a path escapes the workspace or is malformed; `code` is stable for tests/UI. */
export class PathAccessError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'PathAccessError'
    this.code = code
  }
}

/** True when `target` is `root` itself or lies beneath it (lexical check on normalized paths). */
export function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

/**
 * Resolves a read path against the real workspace root: rejects null bytes and
 * Windows device/UNC prefixes, requires the resolved path (through symlinks)
 * to stay inside the root, and returns the canonical path (or the lexical
 * candidate when the target does not exist yet).
 */
export async function resolveWorkspacePath(workspaceRoot: string, inputPath: string): Promise<string> {
  const rootReal = await realpath(workspaceRoot)
  const candidate = buildCandidate(rootReal, inputPath)

  let targetReal: string
  try {
    targetReal = await realpath(candidate)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return candidate
    throw error
  }

  if (!isPathInside(rootReal, targetReal)) {
    throw new PathAccessError('PATH_OUTSIDE_WORKSPACE', `Path escapes workspace: ${inputPath}`)
  }

  return targetReal
}

/**
 * Resolves a write target: rejects escapes through symlinked ancestors by
 * canonicalizing the nearest existing ancestor (parents may legitimately not
 * exist), and returns the lexical candidate inside the real root.
 */
export async function resolveWorkspaceWritePath(workspaceRoot: string, inputPath: string): Promise<string> {
  const rootReal = await realpath(workspaceRoot)
  const candidate = buildCandidate(rootReal, inputPath)

  let existing: string
  try {
    existing = await realpath(candidate)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    const ancestor = await findExistingAncestor(dirname(candidate))
    existing = await realpath(ancestor)
  }

  if (!isPathInside(rootReal, existing)) {
    throw new PathAccessError('PATH_OUTSIDE_WORKSPACE', `Path escapes workspace: ${inputPath}`)
  }

  return candidate
}

function buildCandidate(rootReal: string, inputPath: string): string {
  if (inputPath.includes('\0')) {
    throw new PathAccessError('PATH_INVALID', 'Path contains a null byte')
  }

  const hasDevicePrefix =
    inputPath.startsWith('\\\\?\\') ||
    inputPath.startsWith('\\\\.\\') ||
    inputPath.startsWith('//?/') ||
    inputPath.startsWith('//./')
  if (hasDevicePrefix) {
    throw new PathAccessError('PATH_OUTSIDE_WORKSPACE', 'Device and UNC paths are not allowed')
  }

  const candidate = resolve(rootReal, inputPath)

  if (!isPathInside(rootReal, candidate)) {
    throw new PathAccessError('PATH_OUTSIDE_WORKSPACE', `Path escapes workspace: ${inputPath}`)
  }

  return candidate
}

async function findExistingAncestor(start: string): Promise<string> {
  let current = start

  while (true) {
    try {
      await lstat(current)
      return current
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      const parent = dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}
