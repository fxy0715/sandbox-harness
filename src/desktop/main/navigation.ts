// Pure navigation policy helper so it can be unit tested without Electron.
export function isAllowedNavigation(targetUrl: string, allowedUrl: string): boolean {
  try {
    const target = new URL(targetUrl)
    const allowed = new URL(allowedUrl)

    if (allowed.protocol === 'file:') {
      return target.protocol === 'file:' && target.pathname === allowed.pathname
    }

    return target.origin === allowed.origin
  } catch {
    return false
  }
}
