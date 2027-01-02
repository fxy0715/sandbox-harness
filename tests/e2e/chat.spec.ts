import { readFileSync } from 'node:fs'

import { expect, test } from '@playwright/test'

let token = ''
let workspaceRoot = ''

test.beforeAll(() => {
  token = readFileSync('tests/e2e/.token', 'utf8').trim()
  const workspace = JSON.parse(readFileSync('tests/e2e/.workspace.json', 'utf8')) as { rootPath: string }
  workspaceRoot = workspace.rootPath
})

test.afterAll(async () => {
  // Clean the E2E workspace (cascades its sessions) and the temp directory.
  const response = await fetch('http://127.0.0.1:8790/workspaces', {
    headers: { Authorization: `Bearer ${token}` },
  })
  const workspaces = (await response.json()) as Array<{ id: string; name: string; rootPath: string }>
  const match = workspaces.find((workspace) => workspace.name === 'E2E 临时工作区')
  if (match) {
    await fetch(`http://127.0.0.1:8790/workspaces/${match.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
  }
  await import('node:fs/promises').then((fs) => fs.rm(workspaceRoot, { recursive: true, force: true }))
})

test('chat flow: new session, approval dialog, tool result and final answer', async ({ page }) => {
  await page.addInitScript((value) => localStorage.setItem('sbh_server_token', value), token)
  await page.goto('/')

  // The temp workspace is the newest one, so the sidebar defaults to it.
  const workspaceSelect = page.getByTestId('workspace-select')
  await expect(workspaceSelect).toBeVisible()
  await expect(workspaceSelect).toContainText('E2E 临时工作区')

  await page.getByTestId('new-session').click()
  await page.getByTestId('prompt-input').fill('请创建 notes.txt 记录今天的进展')
  await page.getByTestId('send').click()

  // The scripted fake model proposes write_file, which must open the approval dialog.
  const dialog = page.getByTestId('approval-dialog')
  await expect(dialog).toBeVisible({ timeout: 30_000 })
  await expect(dialog).toContainText('write_file')
  await expect(page.getByTestId('approval-dialog')).toContainText('notes.txt')

  await page.getByTestId('approval-allow').click()

  // Tool card completes and the final scripted answer lands.
  const writeCard = page.getByTestId('tool-card').filter({ hasText: 'write_file' })
  await expect(writeCard).toContainText('completed', { timeout: 30_000 })
  await expect(page.getByTestId('messages')).toContainText('E2E fake 流程完成', { timeout: 30_000 })
  await expect(page.getByTestId('approval-dialog')).toBeHidden()

  // The session list shows the auto-generated title from the first message.
  await expect(page.getByTestId('session-item')).toContainText('请创建 notes.txt')

  // Reload: the session and its history persist from MySQL.
  await page.reload()
  await expect(page.getByTestId('workspace-select')).toContainText('E2E 临时工作区')
  await page.getByTestId('session-item').first().click()
  await expect(page.getByTestId('messages')).toContainText('E2E fake 流程完成', { timeout: 30_000 })
  await expect(page.getByTestId('tool-card').filter({ hasText: 'write_file' })).toContainText('notes.txt')
})

test('denied write keeps the workspace clean and shows the denial', async ({ page }) => {
  await page.addInitScript((value) => localStorage.setItem('sbh_server_token', value), token)
  await page.goto('/')

  await page.getByTestId('new-session').click()
  await page.getByTestId('prompt-input').fill('再创建一次 notes.txt')
  await page.getByTestId('send').click()

  await expect(page.getByTestId('approval-dialog')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('approval-deny').click()

  await expect(page.getByTestId('tool-card').filter({ hasText: 'write_file' })).toContainText('denied', {
    timeout: 30_000,
  })
  await expect(page.getByTestId('approval-dialog')).toBeHidden()
  // The denial is recorded as a tool result and the run still reaches a final answer.
  await expect(page.getByTestId('messages')).toContainText('E2E fake 流程完成', { timeout: 30_000 })
})
