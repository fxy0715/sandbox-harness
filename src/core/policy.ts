/** `readOnly` denies side-effecting tools; `workspaceWrite` allows them after approval. */
export type PermissionPolicy = 'readOnly' | 'workspaceWrite'

/** Outcome of the static policy check before any model review or user prompt. */
export type PolicyDecision = { type: 'allow' } | { type: 'deny'; reason: string } | { type: 'ask'; reason: string }

/** The subset of a tool definition the policy needs. */
export interface PolicyToolInfo {
  name: string
  readOnly: boolean
}

/**
 * Read-only tools are always allowed; side-effecting tools are denied under
 * `readOnly` and require an approval prompt under `workspaceWrite`.
 */
export function decideToolPermission(tool: PolicyToolInfo, policy: PermissionPolicy): PolicyDecision {
  if (tool.readOnly) return { type: 'allow' }
  if (policy === 'readOnly') {
    return { type: 'deny', reason: `Policy readOnly denies tool ${tool.name}` }
  }
  return { type: 'ask', reason: `Tool ${tool.name} has side effects and requires approval` }
}
