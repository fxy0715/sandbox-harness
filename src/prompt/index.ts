import type { LlmMessage } from '../llm/types.js'

/** Fallback system prompt used when the caller does not supply one. */
export const DEFAULT_SYSTEM_PROMPT = [
  'You are sandbox-harness, a local-first coding assistant.',
  'Use the available read-only tools to inspect the workspace before answering.',
  'Stay inside the workspace boundary and report tool errors honestly.',
].join('\n')

export interface PromptInput {
  prompt: string
  systemPrompt?: string
  history?: LlmMessage[]
}

/** Prepends the system message and replays history before the new user prompt. */
export function buildInitialMessages(input: PromptInput): LlmMessage[] {
  const system: LlmMessage = {
    role: 'system',
    content: input.systemPrompt ?? DEFAULT_SYSTEM_PROMPT,
  }

  return [system, ...(input.history ?? []), { role: 'user', content: input.prompt }]
}
