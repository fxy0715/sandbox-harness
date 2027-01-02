import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

/** Directories pruned from workspace walks to keep results small and deterministic. */
export const IGNORED_DIRECTORIES = new Set(['.git', 'node_modules', 'dist', 'out', 'coverage'])

/** Recursively lists regular files under `baseDir`, skipping ignored directories and honoring `signal`. */
export async function walkFiles(baseDir: string, signal?: AbortSignal): Promise<string[]> {
  const files: string[] = []
  const entries = await readdir(baseDir, { withFileTypes: true })

  for (const entry of entries) {
    signal?.throwIfAborted()

    const fullPath = join(baseDir, entry.name)
    if (entry.isDirectory()) {
      if (!IGNORED_DIRECTORIES.has(entry.name)) {
        files.push(...(await walkFiles(fullPath, signal)))
      }
    } else if (entry.isFile()) {
      files.push(fullPath)
    }
  }

  return files
}
