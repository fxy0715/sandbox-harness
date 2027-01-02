// Full-access approval grants, keyed by the renderer that requested them.
// A WeakMap keeps closed windows from leaving residue; Electron navigation and
// crash events are wired by the IPC adapter and call revoke().

export interface ApprovalGrant {
  /** Session the grant applies to; null while bound to a not-yet-created session. */
  sessionId: string | null
  workspaceId: string | undefined
  root: string
}

/** The session a created workspace grant may be carried over to. */
export interface GrantSession {
  id: string
  workspaceId: string
  workspaceRoot: string
}

/**
 * Pure full-access grant store keyed by renderer (`WeakMap`). The IPC adapter
 * revokes on navigation/crash and calls the lifecycle helpers below; issuing a
 * grant always requires a native confirmation in ipc.ts.
 */
export class ApprovalGrants<TKey extends object = object> {
  private readonly grants = new WeakMap<TKey, ApprovalGrant>()

  get(owner: TKey): ApprovalGrant | undefined {
    return this.grants.get(owner)
  }

  issue(owner: TKey, grant: ApprovalGrant): void {
    this.grants.set(owner, grant)
  }

  revoke(owner: TKey): void {
    this.grants.delete(owner)
  }

  /** True when a full-access run in this session is covered by an existing grant. */
  allowsFull(owner: TKey, sessionId: string): boolean {
    return this.grants.get(owner)?.sessionId === sessionId
  }

  /** Revoke unless the grant is bound to the given session. */
  revokeUnlessSession(owner: TKey, sessionId: unknown): void {
    if (this.grants.get(owner)?.sessionId !== sessionId) this.grants.delete(owner)
  }

  /** Revoke after the workspace root changed (existing approvals no longer apply). */
  revokeWorkspace(owner: TKey, workspaceId: string): void {
    if (this.grants.get(owner)?.workspaceId === workspaceId) this.grants.delete(owner)
  }

  /** Revoke after the bound session is archived or deleted. */
  revokeSession(owner: TKey, sessionId: string): void {
    if (this.grants.get(owner)?.sessionId === sessionId) this.grants.delete(owner)
  }

  /**
   * A session was created while an unbound (workspace-level) grant existed.
   * Always consume the grant; carry it over to the new session only when the
   * renderer asked for full access and the session inherits the same workspace.
   * `expected` is the snapshot read before the async create: if the grant was
   * replaced in the meantime this is a no-op.
   */
  bindCreatedSession(owner: TKey, expected: ApprovalGrant, session: GrantSession, fullAccess: boolean): void {
    if (this.grants.get(owner) !== expected) return
    this.grants.delete(owner)
    if (
      fullAccess &&
      expected.sessionId === null &&
      expected.workspaceId === session.workspaceId &&
      expected.root === session.workspaceRoot
    ) {
      this.grants.set(owner, { ...expected, sessionId: session.id })
    }
  }
}
