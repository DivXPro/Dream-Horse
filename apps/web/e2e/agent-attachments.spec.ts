import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

const WS = 'dreamloom'
const sse = [
  { type: 'start', messageId: 'a1' }, { type: 'text-start', id: 't1' },
  { type: 'text-delta', id: 't1', delta: '已收到附件' }, { type: 'text-end', id: 't1' },
  { type: 'finish', finishReason: 'stop' },
].map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('')

test('Agent 会话附件上传、发送、刷新恢复并下载', async ({ page, request }) => {
  await page.route(`**/api/dramas/${WS}/agent/providers`, (route) => route.fulfill({ json: { providers: [{ id: 'mock', capabilities: { models: ['mock'], toolCalling: true } }], defaultProvider: 'mock' } }))
  await page.route(`**/api/dramas/${WS}/agent/chat`, async (route) => {
    const body = route.request().postDataJSON() as { sessionId?: string; messages?: unknown[] }
    if (body.sessionId && body.messages?.length) {
      const saved = await request.put(`/api/dramas/${WS}/agent/sessions/${body.sessionId}/messages`, {
        data: { messages: body.messages },
      })
      expect(saved.status()).toBe(204)
    }
    await route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream', 'x-vercel-ai-ui-message-stream': 'v1' }, body: sse })
  })
  await page.goto(`/#/dramas/${WS}`)
  await page.getByRole('button', { name: '梦马', exact: true }).click()
  await page.getByLabel('选择附件').setInputFiles('apps/web/e2e/fixtures/agent-note.txt')
  await expect(page.getByTestId('pi-attachments')).toContainText('agent-note.txt')
  await expect(page.getByRole('button', { name: '发送' })).toBeEnabled()
  await page.getByRole('button', { name: '发送' }).click()
  await expect(page.getByText('已收到附件')).toBeVisible()
  await expect(page.getByRole('link', { name: /agent-note.txt/ })).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: '梦马', exact: true }).click()
  await page.getByRole('button', { name: '会话历史' }).click()
  // 列表容器自身是 pi-session-list,与条目共享 pi-session- 前缀:必须在容器内
  //  scope,否则 strict mode 下容器(同样含该文本)与条目一起命中两个元素。
  const sessionRow = page
    .getByTestId('pi-session-list')
    .locator('[data-testid^="pi-session-"]')
    .filter({ hasText: 'agent-note.txt' })
  await sessionRow.getByRole('button', { name: 'agent-note.txt', exact: true }).click()
  const link = page.getByRole('link', { name: /agent-note.txt/ })
  await expect(link).toBeVisible()
  const pending = page.waitForEvent('download')
  await link.click()
  const download = await pending
  expect(download.suggestedFilename()).toBe('agent-note.txt')
  expect(await readFile((await download.path())!, 'utf8')).toBe('DreamHorse agent attachment end-to-end.')
})
