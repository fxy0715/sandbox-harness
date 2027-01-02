import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { DesktopChatMessage, DesktopTool } from '../../../shared/ipc.js'

import type { Step } from '../../../../chat/answer-steps.js'

function CopyButton({ value, label }: { value: string | (() => string); label: string }) {
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 2000)
    return () => clearTimeout(timer)
  }, [feedback])

  async function copy() {
    try {
      await navigator.clipboard.writeText(typeof value === 'string' ? value : value())
      setFeedback('已复制')
    } catch {
      setFeedback('复制失败，请手动复制')
    }
  }

  return (
    <button type="button" className="copy-action" onClick={() => void copy()} aria-live="polite">
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        aria-hidden="true"
      >
        {feedback === '已复制' ? (
          <path d="m4 12 5 5L20 6" />
        ) : (
          <>
            <rect x="8" y="8" width="13" height="13" rx="3" />
            <path d="M15 5a2 2 0 0 0-2-2H6a3 3 0 0 0-3 3v7a2 2 0 0 0 2 2" />
          </>
        )}
      </svg>
      {feedback || label}
    </button>
  )
}

function CodeBlock({ children, language }: { children: ReactNode; language: string }) {
  const pre = useRef<HTMLPreElement>(null)
  return (
    <div className="code-block">
      <div className="code-toolbar">
        <span>{language || '代码'}</span>
        <CopyButton value={() => pre.current?.textContent ?? ''} label="复制代码" />
      </div>
      <pre ref={pre}>{children}</pre>
    </div>
  )
}

const components: Components = {
  table({ children }) {
    return (
      <div className="table-scroll">
        <table>{children}</table>
      </div>
    )
  },
  pre({ children, node }) {
    const code = node?.children[0]
    const classes = code?.type === 'element' ? String(code.properties.className ?? '') : ''
    return <CodeBlock language={classes.match(/language-([^,\s]+)/)?.[1] ?? ''}>{children}</CodeBlock>
  },
}

const RichText = memo(function RichText({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown components={components} remarkPlugins={[remarkGfm]}>
        {text}
      </Markdown>
    </div>
  )
})

const toolLabels = {
  pending: '准备中',
  reviewing: '模型评估中',
  waiting: '等待审批',
  running: '执行中',
  denied: '已拒绝',
  failed: '失败',
  completed: '已完成',
  interrupted: '未收到结果',
}

const toolNames: Record<string, string> = {
  read_file: '读取文件',
  write_file: '写入文件',
  edit_file: '编辑文件',
  run_shell: '执行命令',
  glob: '查找文件',
  grep: '搜索内容',
}

function ProcessStep({ step }: { step: Step }) {
  if ('text' in step)
    return (
      <>
        {step.thinking && (
          <details className="thinking">
            <summary>思考过程</summary>
            <pre>{step.thinking}</pre>
          </details>
        )}
        {step.text && <RichText text={step.text} />}
      </>
    )
  return (
    <details className="tool-card" data-state={step.state}>
      <summary>
        {toolNames[step.name] ?? step.name} · <span>{toolLabels[step.state]}</span>
        {step.fullAccess && ' · 完全访问权限'}
        {step.autoApproved && ' · 低风险自动通过'}
        {step.durationMs !== undefined && step.state !== 'denied' && ` · ${step.durationMs} ms`}
        {step.truncated && ' · 输出已截断'}
      </summary>
      <pre>
        {step.name} {step.args}
      </pre>
      {step.output && <pre>{step.output}</pre>}
    </details>
  )
}

/** Renders the live streaming answer (steps in arrival order) while a run is in progress. */
export function Answer({ steps, live = false }: { steps: Step[]; live?: boolean }) {
  const last = steps.at(-1)
  const answer = last && 'text' in last ? last : undefined
  const process = answer ? steps.slice(0, -1) : steps
  const tools = process.filter((step): step is DesktopTool => 'state' in step)
  const issues = tools.filter((tool) => ['failed', 'denied', 'interrupted'].includes(tool.state))
  const busy = last && 'state' in last && ['running', 'pending', 'waiting', 'reviewing'].includes(last.state)
  return (
    <article className="message assistant">
      {process.length > 0 && (
        <details className="process" open={live || !answer?.text}>
          <summary>
            执行过程{tools.length > 0 && ` · ${tools.length} 次工具调用`}
            {issues.length > 0 && <span> · {issues.length} 次未成功</span>}
          </summary>
          <div className="process-body">
            {process.map((step, i) => (
              <ProcessStep key={'id' in step ? step.id : i} step={step} />
            ))}
          </div>
        </details>
      )}
      {answer && <ProcessStep step={answer} />}
      {live && !busy && (
        <div className="stream-state" role="status">
          <i aria-hidden="true" />
          {answer?.text ? '正在回答' : '正在思考'}
        </div>
      )}
      {!live && answer?.text && <CopyButton value={answer.text} label="复制回答" />}
    </article>
  )
}

/** Renders persisted assistant turns (collapsible tool activity + Markdown). */
export const Transcript = memo(function Transcript({ messages }: { messages: DesktopChatMessage[] }) {
  const turns: { id: string; question: string; steps: Step[] }[] = []
  for (const message of messages) {
    const text = message.content
      .filter((part) => part.type === 'text')
      .map((part) => part.text)
      .join('')
    if (message.role === 'user') {
      turns.push({ id: message.id, question: text, steps: [] })
      continue
    }
    const turn = turns.at(-1)
    if (!turn) continue
    if (message.tool) turn.steps.push(message.tool)
    else if (message.role === 'assistant' && text) {
      const thinking = message.content
        .filter((part) => part.type === 'thinking')
        .map((part) => part.text)
        .join('')
      turn.steps.push({ text, thinking })
    }
  }
  return turns.map(({ id, question, steps }) => (
    <div key={id}>
      <article className="message user">
        <div className="bubble">{question}</div>
      </article>
      {steps.length > 0 && <Answer steps={steps} />}
    </div>
  ))
})
