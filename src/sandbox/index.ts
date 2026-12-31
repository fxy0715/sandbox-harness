import { realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'

export class PathAccessError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'PathAccessError'
    this.code = code
  }
}

export function isPathInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

export async function resolveWorkspacePath(workspaceRoot: string, inputPath: string): Promise<string> {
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

  const rootReal = await realpath(workspaceRoot)
  const candidate = resolve(rootReal, inputPath)

  if (!isPathInside(rootReal, candidate)) {
    throw new PathAccessError('PATH_OUTSIDE_WORKSPACE', `Path escapes workspace: ${inputPath}`)
  }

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
