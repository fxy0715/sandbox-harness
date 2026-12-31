import { expect, it } from 'vitest'
import { chatTitle } from '../../src/desktop/main/chat-title.js'

it('uses the opening question for both legacy and new chats', () => {
  expect(chatTitle('新对话')).toBe('新聊天')
  expect(chatTitle('新聊天', '  检查\n  模型配置 ')).toBe('检查 模型配置')
  expect(chatTitle('自定义名称', '问题')).toBe('自定义名称')
})

it('bounds titles without splitting surrogate pairs and masks token values', () => {
  const prefix = '问'.repeat(31) + '📁'
  expect(chatTitle('新对话', prefix + '？')).toBe(prefix + '…')
  expect(chatTitle('新聊天', 'tok_example')).toBe('[REDACTED]')
})
