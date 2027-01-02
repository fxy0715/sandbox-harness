import type { DesktopApproval } from '../api.js'

interface Props {
  approval: DesktopApproval
  onDecide: (decision: 'allow_once' | 'deny') => void
}

/** Modal shown while a tool call waits for the user's decision. */
export function ApprovalDialog({ approval, onDecide }: Props) {
  return (
    <div className="approval" data-testid="approval-dialog">
      <div className="approval-body">
        <h3>工具审批{approval.notice ? `（${approval.notice}）` : ''}</h3>
        <p className="approval-tool">{approval.name}</p>
        <pre className="approval-args">{approval.args}</pre>
        <div className="approval-actions">
          <button data-testid="approval-allow" onClick={() => onDecide('allow_once')}>
            允许一次
          </button>
          <button data-testid="approval-deny" className="danger" onClick={() => onDecide('deny')}>
            拒绝
          </button>
        </div>
      </div>
    </div>
  )
}
