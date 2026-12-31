export type PermissionPolicy = 'readOnly' | 'workspaceWrite'

export type PolicyDecision =
  | { type: 'allow' }
  | { type: 'deny'; reason: string }
  | { type: 'ask'; reason: string }

export interface PolicyToolInfo {
  name: string
  readOnly: boolean
}

export function decideToolPermission(
  tool: PolicyToolInfo,
  policy: PermissionPolicy,
): PolicyDecision {
  if (tool.readOnly) return { type: 'allow' }
  if (policy === 'readOnly') {
    return { type: 'deny', reason: `Policy readOnly denies tool ${tool.name}` }
  }
  return { type: 'ask', reason: `Tool ${tool.name} has side effects and requires approval` }
}
