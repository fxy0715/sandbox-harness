import { describe, expect, it } from 'vitest'

import { ApprovalGrants } from '../../src/desktop/main/approval-grants.js'

interface Owner {
  name: string
}

const owner = (name: string): Owner => ({ name })
const grant = { sessionId: 's1', workspaceId: 'w1', root: '/ws' }

describe('ApprovalGrants', () => {
  it('issues, reads and revokes grants per owner', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    expect(grants.get(window)).toBeUndefined()
    grants.issue(window, grant)
    expect(grants.get(window)).toEqual(grant)
    expect(grants.get(owner('b'))).toBeUndefined()
    grants.revoke(window)
    expect(grants.get(window)).toBeUndefined()
  })

  it('only allows full access for the granted session', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    grants.issue(window, grant)
    expect(grants.allowsFull(window, 's1')).toBe(true)
    expect(grants.allowsFull(window, 's2')).toBe(false)
    expect(grants.allowsFull(owner('b'), 's1')).toBe(false)
    expect(grants.allowsFull(window, 's1')).toBe(true)
    expect(grants.allowsFull(owner('b'), 's1')).toBe(false)
  })

  it('revokeUnlessSession drops a grant when the session no longer matches', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    grants.issue(window, grant)
    grants.revokeUnlessSession(window, 's1')
    expect(grants.get(window)).toEqual(grant)
    grants.revokeUnlessSession(window, 's2')
    expect(grants.get(window)).toBeUndefined()
    // A grant bound to a session is also dropped by a non-string lookup.
    grants.issue(window, grant)
    grants.revokeUnlessSession(window, undefined)
    expect(grants.get(window)).toBeUndefined()
  })

  it('revokes grants when their workspace or session is touched', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    grants.issue(window, grant)
    grants.revokeWorkspace(window, 'other')
    grants.revokeSession(window, 'other')
    expect(grants.get(window)).toEqual(grant)
    grants.revokeWorkspace(window, 'w1')
    expect(grants.get(window)).toBeUndefined()

    grants.issue(window, grant)
    grants.revokeSession(window, 's1')
    expect(grants.get(window)).toBeUndefined()
  })

  it('carries an unbound workspace grant over to the first created session', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    const pending = { sessionId: null, workspaceId: 'w1', root: '/ws' }
    grants.issue(window, pending)
    grants.bindCreatedSession(window, pending, { id: 's1', workspaceId: 'w1', workspaceRoot: '/ws' }, true)
    expect(grants.get(window)).toEqual({ ...pending, sessionId: 's1' })
    expect(grants.allowsFull(window, 's1')).toBe(true)
  })

  it('consumes the grant without carrying it over when the session does not match', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    const pending = { sessionId: null, workspaceId: 'w1', root: '/ws' }
    grants.issue(window, pending)
    // Different workspace root.
    grants.bindCreatedSession(window, pending, { id: 's1', workspaceId: 'w1', workspaceRoot: '/other' }, true)
    expect(grants.get(window)).toBeUndefined()

    grants.issue(window, pending)
    grants.bindCreatedSession(window, pending, { id: 's1', workspaceId: 'w1', workspaceRoot: '/ws' }, false)
    expect(grants.get(window)).toBeUndefined()

    // A grant that is already bound to a session is only consumed.
    const bound = { sessionId: 's0', workspaceId: 'w1', root: '/ws' }
    grants.issue(window, bound)
    grants.bindCreatedSession(window, bound, { id: 's1', workspaceId: 'w1', workspaceRoot: '/ws' }, true)
    expect(grants.get(window)).toBeUndefined()
  })

  it('ignores a create that resolves after the grant was replaced or revoked', () => {
    const grants = new ApprovalGrants<Owner>()
    const window = owner('a')
    const stale = { sessionId: null, workspaceId: 'w1', root: '/ws' }
    grants.issue(window, stale)
    const fresh = { sessionId: null, workspaceId: 'w1', root: '/ws' }
    grants.issue(window, fresh)
    grants.bindCreatedSession(window, stale, { id: 's1', workspaceId: 'w1', workspaceRoot: '/ws' }, true)
    expect(grants.get(window)).toBe(fresh)

    grants.revoke(window)
    grants.bindCreatedSession(window, fresh, { id: 's1', workspaceId: 'w1', workspaceRoot: '/ws' }, true)
    expect(grants.get(window)).toBeUndefined()
  })
})
