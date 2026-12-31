import { useEffect, useState } from 'react'

import type { DesktopAppInfo } from '../../shared/ipc.js'

export function App() {
  const [appInfo, setAppInfo] = useState<DesktopAppInfo | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true

    window.desktop
      .getAppInfo()
      .then((info) => {
        if (active) setAppInfo(info)
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Unknown error')
      })

    return () => {
      active = false
    }
  }, [])

  return (
    <main className="shell">
      <header>
        <p className="eyebrow">sandbox-harness</p>
        <h1>Desktop shell</h1>
        <p className="lede">
          Electron 桌面端脚手架已就绪；业务界面与核心服务将在后续里程碑接入。
        </p>
      </header>

      <section className="card" aria-live="polite">
        {error ? (
          <p className="error">无法读取应用信息：{error}</p>
        ) : appInfo ? (
          <dl>
            <div>
              <dt>应用</dt>
              <dd>
                {appInfo.name} {appInfo.version}
              </dd>
            </div>
            <div>
              <dt>平台</dt>
              <dd>{appInfo.platform}</dd>
            </div>
            <div>
              <dt>Electron</dt>
              <dd>{appInfo.electronVersion}</dd>
            </div>
            <div>
              <dt>Chromium</dt>
              <dd>{appInfo.chromeVersion}</dd>
            </div>
            <div>
              <dt>Node</dt>
              <dd>{appInfo.nodeVersion}</dd>
            </div>
          </dl>
        ) : (
          <p className="muted">正在读取桌面环境信息…</p>
        )}
      </section>

      <footer>Renderer 仅通过 preload 暴露的受限 API 与 main 进程通信。</footer>
    </main>
  )
}
