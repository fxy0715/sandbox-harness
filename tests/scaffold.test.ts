import { describe, expect, it } from 'vitest'

import * as cli from '../src/cli/index.js'
import * as chat from '../src/chat/index.js'
import * as core from '../src/core/index.js'
import * as root from '../src/index.js'
import * as llm from '../src/llm/index.js'
import * as prompt from '../src/prompt/index.js'
import * as sandbox from '../src/sandbox/index.js'
import * as server from '../src/server/index.js'
import * as session from '../src/session/index.js'
import * as tools from '../src/tools/index.js'

describe('scaffold', () => {
  it('loads the package and module entry modules', () => {
    const modules = { root, cli, chat, core, llm, tools, sandbox, session, prompt, server }

    for (const mod of Object.values(modules)) {
      expect(mod).toBeTypeOf('object')
    }
  })
})
