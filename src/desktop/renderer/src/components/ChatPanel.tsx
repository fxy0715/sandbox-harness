import type { RefObject } from 'react'

import type { Step } from '../../../../chat/answer-steps.js'
import type {
  ApprovalMode,
  DesktopApproval,
  DesktopChatMessage,
  DesktopChatSession,
  DesktopModelOption,
  DesktopWorkspace,
} from '../../../shared/ipc.js'
import { Answer, Transcript } from './Answer.js'
import { ApprovalSelect } from './ApprovalSelect.js'
import { FOLDER_PATH, WorkspaceIcon } from './icons.js'
import { ModelSelect } from './ModelSelect.js'

const SUGGESTIONS = ['介绍一下这个工作区', '帮我梳理项目结构', '接下来可以做什么？']

export interface ChatPanelProps {
  error: string | null
  workspacesLoaded: boolean
  activeWorkspace: DesktopWorkspace | null
  activeWorkspaceId: string | null
  activeSession: DesktopChatSession | null
  activeSessionId: string | null
  messages: DesktopChatMessage[]
  sending: boolean
  managing: boolean
  changingMode: boolean
  loadingSessions: boolean
  steps: Step[]
  approvalMode: ApprovalMode
  approval: DesktopApproval | null
  showLatest: boolean
  input: string
  canAssist: boolean
  selectedModel: string
  modelOptions: DesktopModelOption[]
  transcript: RefObject<HTMLElement | null>
  composer: RefObject<HTMLTextAreaElement | null>
  onInputChange: (value: string) => void
  onSend: () => void
  onScrollToLatest: () => void
  onFollowChange: (following: boolean) => void
  onCreateWorkspace: () => void
  onChangeApprovalMode: (mode: ApprovalMode) => void
  onChangeModel: (model: string) => void
  onDecide: (decision: 'allow_once' | 'deny') => void
}

/** Main pane: header, transcript/streamed answer, approval panel and the composer toolbar. */
export function ChatPanel(props: ChatPanelProps) {
  const {
    error,
    workspacesLoaded,
    activeWorkspace,
    activeWorkspaceId,
    activeSession,
    activeSessionId,
    messages,
    sending,
    managing,
    changingMode,
    loadingSessions,
    steps,
    approvalMode,
    approval,
    showLatest,
    input,
    canAssist,
    selectedModel,
    modelOptions,
    transcript,
    composer,
  } = props

  if (!activeWorkspace) {
    return (
      <main className="chat-panel">
        {error ? (
          <div className="error-banner" role="alert">
            {error}
          </div>
        ) : workspacesLoaded ? (
          <section className="empty-state workspace-empty">
            <div className="empty-icon">
              <WorkspaceIcon path={FOLDER_PATH} />
            </div>
            <h2>添加工作区，开始聊天</h2>
            <p>选择电脑上的一个文件夹，作为新对话的工作目录。</p>
            <button type="button" onClick={props.onCreateWorkspace}>
              <WorkspaceIcon path="M12 5v14M5 12h14" />
              添加工作区
            </button>
          </section>
        ) : (
          <p className="empty-state" role="status">
            正在加载工作区…
          </p>
        )}
      </main>
    )
  }

  return (
    <main className="chat-panel">
      <header className="chat-header">
        <div>
          <p className="eyebrow">SANDBOX HARNESS</p>
          <h1 title={activeSession?.title}>{activeSession?.title ?? '新聊天'}</h1>
        </div>
        <span className="header-workspace">
          <span className="header-workspace-dot" aria-hidden="true" />
          {activeWorkspace.name}
        </span>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}

      <section
        className="messages"
        ref={transcript}
        aria-label="对话内容"
        onScroll={(event) => {
          const panel = event.currentTarget
          props.onFollowChange(panel.scrollHeight - panel.scrollTop - panel.clientHeight < 48)
        }}
      >
        {messages.length === 0 && !sending ? (
          <div className="empty-state">
            <div className="empty-icon" aria-hidden="true">
              S
            </div>
            <h2>今天想做点什么？</h2>
            <p>
              可以直接提问，也可以让我查看工作区。
              {approvalMode === 'full'
                ? '当前对话可直接修改文件和执行命令。'
                : approvalMode === 'assist'
                  ? '低风险操作将自动审批，其他操作由你确认。'
                  : '修改文件或执行命令前会请你确认。'}
            </p>
            <div className="suggestion-chips">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="suggestion-chip"
                  onClick={() => props.onInputChange(suggestion)}
                  disabled={sending || !activeWorkspaceId}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <Transcript messages={messages} />
        )}
        {sending && <Answer live steps={steps} />}
      </section>

      {showLatest && (
        <div className="latest-anchor">
          <button type="button" title="回到最新消息" aria-label="回到最新消息" onClick={props.onScrollToLatest}>
            <WorkspaceIcon path="M12 4v16m-7-7 7 7 7-7" />
          </button>
        </div>
      )}

      <form
        className="composer"
        onSubmit={(event) => {
          event.preventDefault()
          props.onSend()
        }}
      >
        {approval && (
          <section className="approval-panel" aria-label="工具审批" role="region">
            <strong>请求执行 {approval.name}</strong>
            {approval.notice && <div className="review-notice">{approval.notice}</div>}
            <div>工作区 · {approval.workspace}</div>
            {approval.name === 'run_shell' && <b>此命令以当前用户权限运行，可能影响工作区外的文件或访问网络。</b>}
            <pre dir="ltr">{approval.args}</pre>
            <footer>
              <span>5 分钟未处理将自动拒绝</span>
              <button type="button" onClick={() => props.onDecide('deny')}>
                拒绝
              </button>
              <button type="button" onClick={() => props.onDecide('allow_once')}>
                允许一次
              </button>
            </footer>
          </section>
        )}
        <div className="composer-box" hidden={!!approval}>
          <textarea
            ref={composer}
            value={input}
            onChange={(event) => props.onInputChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                props.onSend()
              }
            }}
            placeholder="输入消息，Enter 发送，Shift+Enter 换行"
            rows={2}
            disabled={sending || managing}
          />
          <div className="composer-toolbar">
            <ApprovalSelect
              key={activeSessionId}
              value={approvalMode}
              canAssist={canAssist}
              disabled={sending || managing || changingMode || loadingSessions}
              onChange={props.onChangeApprovalMode}
            />
            <ModelSelect
              options={modelOptions}
              value={selectedModel}
              disabled={sending || managing || changingMode || loadingSessions}
              onChange={props.onChangeModel}
            />
            <button
              className="send-button"
              type="submit"
              disabled={sending || managing || changingMode || loadingSessions || input.trim().length === 0}
              aria-label="发送消息"
              title="发送消息"
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M12 19V5" />
                <path d="m5 12 7-7 7 7" />
              </svg>
            </button>
          </div>
        </div>
      </form>
    </main>
  )
}
