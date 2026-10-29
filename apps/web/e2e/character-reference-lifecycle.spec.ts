import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

/**
 * 人物引用生命周期（真实 server + 真实 web dev server）：
 * 建人物 → 人物块选角 → 写台词 → 正文 @人物 → 改名（人物块/mention/导出
 * 都跟新名）→ 删除（引用保留为未知角色、台词不丢）→ 重新关联（只改人物块，
 * mention 仍是未知引用）。
 *
 * 共享 workspace 注意：workers: 1 按文件名字典序串行，本 spec 排在 app-flow
 * 之后、entity-grid 之前。前面 spec 已在末场追加了各自的块，所以这里不硬编码
 * 块数量，只用 `.last()` 定位本次新增的块，并用自己的角色名过滤卡片；结尾
 * 删除本 spec 创建的角色（服务端轮询确认 DELETE 已落库），不污染后续 spec。
 *
 * 键盘流适配（brief 授权按实际组件行为修正定位，不绕过 UI）：
 * dialogue 上回车会立刻新建 characterCue 并自动打开选角 popup（见
 * script-tab-cycle 的 insertNextBlock + auto-edit），此时再输入 `@...` 会落进
 * picker 的搜索框而不是正文。因此台词输入后不再回车；改为点击第一条 action
 * 块、End、输入 `@生命周期`，让 mention suggestion 在正文里打开。这样本次流程
 * 只有一个新人物块（`.last()` 无歧义）和一条新对白（台词断言无歧义）。
 */
test('人物引用生命周期：改名同步、删除保留未知引用、重新关联', async ({ page, request }) => {
  // 多段导航 + 下载 + 两次服务端落库轮询，默认 30s 偏紧。
  test.setTimeout(120_000)

  const charactersUrl = '/api/workspaces/workspace_dreamloom/characters'
  type CharacterDto = { id: string; name: string }
  const serverCharacters = async (): Promise<CharacterDto[]> => {
    const res = await request.get(charactersUrl)
    if (!res.ok()) throw new Error(`GET ${charactersUrl} failed: ${res.status}`)
    return ((await res.json()) as { characters: CharacterDto[] }).characters
  }

  // ── 1. 人物区：新建角色「生命周期角色」──────────────────────────────────
  await page.goto('/#/scripts/workspace_dreamloom/characters')
  await expect(page.getByTestId('characters-view')).toBeVisible()
  await page.getByRole('button', { name: '新建角色' }).click()
  const drawer = page.getByTestId('entity-edit-drawer')
  await expect(drawer).toBeVisible()
  await page.getByLabel('角色名称').fill('生命周期角色')
  await drawer.getByRole('button', { name: '保存' }).click()
  await expect(drawer).toBeHidden()
  await expect(
    page.locator('[data-testid^="entity-card-"]').filter({ hasText: '生命周期角色' }),
  ).toBeVisible()

  // ── 2. 写作区：新人物块选角 → 写台词 → 正文插入 @生命周期角色 ───────────
  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()

  // 末条对白（前面 spec 留下的最后一条）End + Enter：下方新增空白人物块，
  // 选角 picker 自动打开。
  await page.locator('[data-block-type="dialogue"]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  const cuePicker = page.locator('.dl-option-popup').first()
  await expect(cuePicker).toBeVisible()
  await cuePicker
    .locator('.dl-option-item')
    .filter({ hasText: /^生命周期角色$/ })
    .click()

  const cue = page.locator('.dl-character-cue').last()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('生命周期角色')

  // 选角后 caret 已交接到 cue 下方的对白（不存在则新建）；显式点它以确保
  // 输入落在这条新对白里（这也是本次唯一新增的对白，`.last()` 无歧义）。
  const dialogue = page.locator('[data-block-type="dialogue"]').last()
  await expect(dialogue).toHaveText('')
  await dialogue.click()
  await page.keyboard.press('End')
  await page.keyboard.type('这句台词必须保留。')
  await expect(dialogue).toHaveText('这句台词必须保留。')

  // 正文 mention：点击第一条 action、End、输入 @ 触发 suggestion。
  const firstAction = page.locator('[data-block-type="action"]').first()
  await firstAction.click()
  await page.keyboard.press('End')
  await page.keyboard.type('@生命周期')
  await expect(page.locator('.dl-mention-popup')).toBeVisible()
  await page.keyboard.press('Enter')
  // mention 就插在这条 action 块里：把定位器收窄到该块，别用文档级 `.last()`
  // （那会让「插进了别的块」或重复 mention 也照样通过）。
  const mention = firstAction.locator('.dl-character-mention')
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('生命周期角色')
  // 引用身份：删除/改名都不能换掉 mention 存的人物 id。
  const characterId = await mention.getAttribute('data-mention-character-id')
  expect(characterId).toBeTruthy()

  // ── 3. 改名为「改名后角色」：人物块与 mention 都跟新名 ──────────────────
  await page.getByRole('button', { name: /人物/ }).click()
  await expect(page.getByTestId('characters-view')).toBeVisible()
  const originalCard = page
    .locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '生命周期角色' })
  await originalCard.getByRole('button', { name: '编辑' }).click()
  await expect(drawer).toBeVisible()
  await page.getByLabel('角色名称').fill('改名后角色')
  await drawer.getByRole('button', { name: '保存' }).click()
  await expect(drawer).toBeHidden()
  await expect(
    page.locator('[data-testid^="entity-card-"]').filter({ hasText: '改名后角色' }),
  ).toBeVisible()

  // 落库门：HttpEntityStore 的 PUT 是后台写；确认改名已在服务端生效，后面的
  // 删除轮询才不会把「从未落库」误判成「已删除」。
  await expect
    .poll(
      async () => (await serverCharacters()).find((item) => item.id === characterId)?.name,
      { timeout: 10_000 },
    )
    .toBe('改名后角色')

  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('改名后角色')
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('改名后角色')

  // ── 4. 导出 .txt：用最新名字，且不含旧名字 ──────────────────────────────
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 .txt' }).click()
  const download = await downloadPromise
  const downloadPath = await download.path()
  expect(downloadPath).not.toBeNull()
  const exported = await readFile(downloadPath!, 'utf8')
  expect(exported).toContain('改名后角色')
  expect(exported).not.toContain('生命周期角色')

  // ── 5. 人物区：删除角色，并等 DELETE 真正落库 ──────────────────────────
  await page.getByRole('button', { name: /人物/ }).click()
  await expect(page.getByTestId('characters-view')).toBeVisible()
  const renamedCard = page
    .locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '改名后角色' })
  await renamedCard.getByRole('button', { name: '编辑' }).click()
  await expect(drawer).toBeVisible()
  await drawer.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()
  await expect(drawer).toBeHidden()

  // 落库门（仓库既有写法）：DELETE 是后台写，轮询服务端直到该角色消失，避免
  // spec 在写落地前收尾。
  await expect
    .poll(
      async () => (await serverCharacters()).some((item) => item.id === characterId),
      { timeout: 10_000 },
    )
    .toBe(false)

  // ── 6. 写作区：人物块/mention 变「未知角色」，台词保留、引用 id 不变 ────
  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('未知角色')
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('未知角色')
  await expect(mention).toHaveAttribute('data-mention-character-id', characterId!)
  await expect(page.locator('[data-block-type="dialogue"]').last()).toHaveText(
    '这句台词必须保留。',
  )

  // ── 7. 重新关联：只点人物块改选「老周」，mention 仍是未知引用 ──────────
  await cue.locator('.dl-heading-segment').click()
  const relinkPicker = page.locator('.dl-option-popup').first()
  await expect(relinkPicker).toBeVisible()
  await relinkPicker
    .locator('.dl-option-item')
    .filter({ hasText: /^老周$/ })
    .click()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('老周')
  // 这不是批量改写剧本：正文 mention 仍指向已删除的原 id。
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('未知角色')
  await expect(mention).toHaveAttribute('data-mention-character-id', characterId!)
})
