export const USAGE = [
  'Usage: sandbox-harness run [--cwd <dir>] [--model <name|fake>] [--policy readOnly|workspaceWrite] [--interactive] [prompt...]',
  '       sandbox-harness serve [--port <n>]',
  '',
  'Default model: SANDBOX_HARNESS_MODEL, or Auto when ONEROUTER_CMAIOT_API_KEY is set, else fake.',
  'cmaiot provider: SANDBOX_HARNESS_PROVIDER=cmaiot, base URL https://onerouter.cmaiot.cn/v1.',
  'Other providers: SANDBOX_HARNESS_API_KEY and optionally SANDBOX_HARNESS_BASE_URL.',
  'With no prompt, run enters interactive mode.',
].join('\n')
