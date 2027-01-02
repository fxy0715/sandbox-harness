import type { DesktopTool } from '../api.js'

/** Tool card: name, state badge, argument summary, output preview and duration. */
export function ToolCard({ tool }: { tool: DesktopTool }) {
  return (
    <div className={`tool-card ${tool.state}`} data-testid="tool-card">
      <div className="tool-head">
        <span className="tool-name">{tool.name}</span>
        <span className="tool-state">{tool.state}</span>
        {tool.autoApproved && <span className="tool-badge">自动审批</span>}
        {tool.fullAccess && <span className="tool-badge">完全访问</span>}
      </div>
      <pre className="tool-args">{tool.args}</pre>
      {tool.output && <pre className="tool-output">{tool.output}</pre>}
      {tool.durationMs !== undefined && <span className="tool-duration">{tool.durationMs}ms</span>}
    </div>
  )
}
