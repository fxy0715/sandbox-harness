export { editFileTool } from './builtin/edit-file.js'
export { globTool } from './builtin/glob.js'
export { grepTool } from './builtin/grep.js'
export { readFileTool } from './builtin/read-file.js'
export { buildChildEnv, runShellTool } from './builtin/run-shell.js'
export { writeFileTool } from './builtin/write-file.js'
export { DEFAULT_MAX_OUTPUT_CHARS, ToolRegistry, truncateOutput } from './registry.js'
export type { ToolContext, ToolDefinition, ToolExecutionResult, ToolOutput } from './types.js'

import { editFileTool } from './builtin/edit-file.js'
import { globTool } from './builtin/glob.js'
import { grepTool } from './builtin/grep.js'
import { readFileTool } from './builtin/read-file.js'
import { runShellTool } from './builtin/run-shell.js'
import { writeFileTool } from './builtin/write-file.js'
import { ToolRegistry } from './registry.js'

/** Registers the built-in tool set: read_file, glob, grep, write_file, edit_file and run_shell. */
export function createBuiltInToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry()
  registry.register(readFileTool)
  registry.register(globTool)
  registry.register(grepTool)
  registry.register(writeFileTool)
  registry.register(editFileTool)
  registry.register(runShellTool)
  return registry
}
