import { describe, expect, it } from 'vitest'

import { createJsonLogger, redactSensitive, summarizeValue } from '../../src/core/index.js'

describe('structured logger and redaction', () => {
it('redacts sensitive keys and token patterns recursively', () => {
    const lines: string[] = []
    const logger = createJsonLogger({
      write: (line) => lines.push(line),
      now: () => '2026-12-31T00:00:00.000Z',
    })

    logger.info('tool.completed', {
      tool: 'run_shell',
      apiKey: 'sk-test-secret',
      nested: {
        authorization: 'Bearer abc.def.ghi',
        password: 'hunter2',
        note: 'token Bearer xyz.123, sk-another-secret and tok_wrHI6M3EfMClGA8SK',
      },
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      ok: true,
    })

    const output = lines[0] ?? ''
    expect(output).not.toContain('sk-test-secret')
    expect(output).not.toContain('abc.def.ghi')
    expect(output).not.toContain('hunter2')
    expect(output).not.toContain('xyz.123')
    expect(output).not.toContain('sk-another-secret')
    expect(output).not.toContain('tok_wrHI6M3EfMClGA8SK')
    expect(JSON.parse(output)).toMatchObject({
      level: 'info',
      event: 'tool.completed',
      tool: 'run_shell',
      apiKey: '[REDACTED]',
      usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
      ok: true,
    })
  })

  it('summarizes values after redaction and truncates long strings', () => {
    const summary = summarizeValue(
      { apiKey: 'sk-test-secret', content: 'x'.repeat(500) },
      60,
    )
    expect(summary).not.toContain('sk-test-secret')
    expect(summary.length).toBeLessThanOrEqual(60)
    expect(summary.endsWith('...')).toBe(true)
    expect(redactSensitive('Bearer secret-value')).toBe('Bearer [REDACTED]')
    expect(redactSensitive('key tok_abc123456 end')).toBe('key [REDACTED] end')
  })
})
