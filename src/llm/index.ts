export { createDefaultFakeAdapter, FakeLlmAdapter, type FakeToolCall, type FakeTurn, type FakeTurnSource } from './fake.js'
export {
  CMAIOT_API_KEY_ENV,
  CMAIOT_BASE_URL,
  CMAIOT_DEFAULT_MODEL,
  CMAIOT_MODELS,
  createOpenAiCompatibleAdapterFromEnv,
  DEFAULT_MODEL_TIMEOUT_MS,
  DEFAULT_OPENAI_BASE_URL,
  loadOpenAiCompatibleConfig,
  loadWorkBuddyModels,
  listAvailableModels,
  OpenAiCompatibleAdapter,
  resolveDefaultModel,
  type OpenAiCompatibleConfig,
  type WorkBuddyModel,
} from './openai-compatible.js'
export type {
  LlmAdapter,
  LlmChatRequest,
  LlmMessage,
  LlmStreamEvent,
  LlmToolSchema,
  LlmTurnResult,
} from './types.js'
