export { globTool } from './builtin/glob.js'
export { grepTool } from './builtin/grep.js'
export { readFileTool } from './builtin/read-file.js'
export { DEFAULT_MAX_OUTPUT_CHARS, ToolRegistry, truncateOutput } from './registry.js'
export type { ToolContext, ToolDefinition, ToolExecutionResult } from './types.js'

import { globTool } from './builtin/glob.js'
import { grepTool } from './builtin/grep.js'
import { readFileTool } from './builtin/read-file.js'
import { ToolRegistry } from './registry.js'

export function createBuiltInToolRegistry(): ToolRegistry {
  const registry = new ToolRegistry()
  registry.register(readFileTool)
  registry.register(globTool)
  registry.register(grepTool)
  return registry
}
