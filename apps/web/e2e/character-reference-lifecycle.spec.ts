import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

/**
 * 人物引用生命周期（真实 server + 真实 web dev server）：
 * 建人物 → 人物块选角 → 写台词 → 正文 @人物 → 改名（人物块/mention/导出
 * 都跟新名）→ 删除（引用保留为未知角色、台词不丢）→ 重新关联（只改人物块，
 * mention 仍是未知引用）。
 *
 * 隔离：整套 spec 共享一个 server 端 workspace（workers: 1，按文件名字典序
 * 串行），所以本次生命周期不再跑在共享的 `episode_001` 里，而是新建一集、
 * 全部编辑只落在这一集，最后通过 UI 删除该集。删除不是「本地内存删掉」就算
 * 数：删除前等 500ms 防抖窗口，删除后轮询 server 的 updates 计数确认这笔记
 * 已落库，再 reload 从 server 文档重新拉取并断言临时集的行已消失。这样
 * `episode_001` 和共享 workspace 文档都不会留下人物块 / 对白 / mention /
 * 临时集残留，后续 spec 拿到的就是本 spec 开始前的状态。
 *
 * 键盘流适配（brief 授权按实际组件行为修正定位，不绕过 UI）：
 * - 新集自带一个场次标题 + 一个空 action；在空 action 里 End + Tab 会原地
 *   转成 characterCue（见 script-tab-cycle），并自动打开选角 popup。
 * - 选角后 `continueWritingAfterPick` 会创建/聚焦 cue 下方的对白；台词输入后
 *   不再回车（回车会立刻新建 characterCue 并打开选角 popup），而是 End 后在
 *   同一条对白里输入 `@...`；dialogue 是合法的 mention 容器，mention 就落在
 *   这条对白内，便于用块级 locator 做「台词 + mention 同块」的精确断言。
 * - 从人物视图点「写作」会回到 `episode_001`（路由没有 episodeId 时取第一集），
 *   所以每次回到写作区都要再点 `episode-item-<id>` 进回临时集。
 *
 * 共享 workspace 注意：`episode_001` 在跑到本 spec 前已被前面的 spec 追加过
 * 内容（00-persistence 给首条 action 追加了标记文本，app-flow 若通过会追加
 * 一场戏和一个「测试角色」cue），因此残留断言以「本 spec 开始时的
 * episode_001 基线」为准：人物块数量回到基线、mention 归零、两条播种对白
 * 仍在、首条 action 内没有 mention 子节点。
 */
test('人物引用生命周期：改名同步、删除保留未知引用、重新关联', async ({ page, request }) => {
  // 新建/进入/删除临时集 + 导出下载 + 三次服务端落库轮询，默认 30s 偏紧。
  test.setTimeout(120_000)

  const charactersUrl = '/api/workspaces/workspace_dreamloom/characters'
  type CharacterDto = { id: string; name: string }
  const serverCharacters = async (): Promise<CharacterDto[]> => {
    const res = await request.get(charactersUrl)
    if (!res.ok()) throw new Error(`GET ${charactersUrl} failed: ${res.status}`)
    return ((await res.json()) as { characters: CharacterDto[] }).characters
  }
  // 落库门（与 00-persistence / episodes 相同）：server 端 updates 条数增长
  // 即确认防抖 flush 已把本地变更写进共享文档。
  const updatesUrl = '/api/workspaces/workspace_dreamloom/updates/meta'
  const updateCount = async (): Promise<number> => {
    const res = await request.get(updatesUrl)
    if (!res.ok()) return -1
    return ((await res.json()) as { count: number }).count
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

  // ── 2. 写作区：先记录共享 `episode_001` 的人物块基线，再建临时集 ─────────
  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()
  // 路由无 episodeId → ScriptView 回退到第一集（episode_001）。
  await expect(page).toHaveURL(/#\/scripts\/workspace_dreamloom$/)
  await expect(page.locator('.dl-scene-heading').first()).toBeVisible()
  // 编辑器挂载时场次标题先出现、人物块 node view 可能晚一拍，先等播种的两条
  // 「林萧」人物块就位再取基线（否则基线可能是 0）。app-flow 通过时会在其后
  // 追加一个「测试角色」块，因此基线用实际数量，不硬编码。
  await expect(page.locator('.dl-character-cue').filter({ hasText: '林萧' })).toHaveCount(2)
  await expect(page.locator('[data-block-type="dialogue"]').first()).toBeVisible()
  const sharedCueCount = await page.locator('.dl-character-cue').count()
  const sharedDialogueCount = await page.locator('[data-block-type="dialogue"]').count()

  await page.getByTestId('episode-create').click()
  await expect(page).toHaveURL(/#\/scripts\/workspace_dreamloom\/episodes\/episode_/)
  const episodeId = page.url().match(/episodes\/(episode_[A-Za-z0-9]+)/)?.[1]
  if (!episodeId) throw new Error(`new episode id not found in URL: ${page.url()}`)
  expect(episodeId).not.toBe('episode_001')
  // 新集自带 1 个场次标题 + 1 个空 action。
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page.locator('.dl-scene-heading')).toHaveCount(1)

  // ── 3. 空 action End + Tab → characterCue，选角「生命周期角色」───────────
  const emptyAction = page.locator('[data-block-type="action"]')
  await expect(emptyAction).toHaveCount(1)
  await emptyAction.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Tab')
  const cuePicker = page.locator('.dl-option-popup').first()
  await expect(cuePicker).toBeVisible()
  // 自动打开的 picker 里搜索框已获得焦点；输入完整名字（精确命中已有条目，
  // 列表里不会出现「创建…」项）后回车选中，与鼠标点选走同一条 Combobox
  // onValueChange 路径。新集场景下 Base UI positioner 会把这个悬浮层算到
  // 视口上方，鼠标点击的 actionability 检查因此无法命中；键盘选择不依赖
  // 悬浮层坐标，仍是真实 UI 交互。
  const pickerSearch = cuePicker.getByRole('combobox', { name: '搜索角色' })
  await expect(pickerSearch).toBeFocused()
  await page.keyboard.type('生命周期角色')
  await page.keyboard.press('Enter')

  const cue = page.locator('.dl-character-cue').last()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('生命周期角色')

  // ── 4. 台词 + 同一条对白内的正文 mention ─────────────────────────────────
  // 选角后 caret 已交接到 cue 下方的对白（不存在则新建）；临时集里此时只有
  // 这一条对白，`.last()` 无歧义。显式点它确保输入落在这条对白里。
  const dialogue = page.locator('[data-block-type="dialogue"]').last()
  await expect(page.locator('[data-block-type="dialogue"]')).toHaveCount(1)
  await expect(dialogue).toHaveText('')
  await dialogue.click()
  await page.keyboard.press('End')
  await page.keyboard.type('这句台词必须保留。')
  // mention 还没插入，这条对白此刻只有台词文本。
  await expect(dialogue).toHaveText('这句台词必须保留。')

  // mention：同一对白里 End 后输入 @，dialogue 是合法 mention 容器。
  await page.keyboard.press('End')
  await page.keyboard.type('@生命周期')
  await expect(page.locator('.dl-mention-popup')).toBeVisible()
  await page.keyboard.press('Enter')
  // 把定位器收窄到这条对白，避免「插进了别的块」或重复 mention 也通过。
  const mention = dialogue.locator('.dl-character-mention')
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('生命周期角色')
  // 引用身份：删除/改名都不能换掉 mention 存的人物 id。
  const characterId = await mention.getAttribute('data-mention-character-id')
  expect(characterId).toBeTruthy()

  // ── 5. 改名为「改名后角色」：人物块与 mention 都跟新名 ──────────────────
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

  // ── 6. 回临时集：cue 与对白内 mention 都显示新名 ─────────────────────────
  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await page.getByTestId(`episode-item-${episodeId}`).click()
  await expect(page).toHaveURL(new RegExp(`/episodes/${episodeId}$`))
  await expect(cue.locator('.dl-heading-segment')).toHaveText('改名后角色')
  await expect(dialogue).toContainText('这句台词必须保留。')
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('改名后角色')

  // ── 7. 导出 .txt：用最新名字，且不含旧名字 ──────────────────────────────
  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 .txt' }).click()
  const download = await downloadPromise
  const downloadPath = await download.path()
  expect(downloadPath).not.toBeNull()
  const exported = await readFile(downloadPath!, 'utf8')
  expect(exported).toContain('改名后角色')
  expect(exported).not.toContain('生命周期角色')

  // ── 8. 人物区：删除角色，并等 DELETE 真正落库 ──────────────────────────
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

  // ── 9. 回临时集：cue/mention 变「未知角色」，台词保留、引用 id 不变 ─────
  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await page.getByTestId(`episode-item-${episodeId}`).click()
  await expect(page).toHaveURL(new RegExp(`/episodes/${episodeId}$`))
  await expect(cue.locator('.dl-heading-segment')).toHaveText('未知角色')
  await expect(dialogue).toContainText('这句台词必须保留。')
  await expect(mention).toHaveCount(1)
  await expect(mention).toHaveText('未知角色')
  await expect(mention).toHaveAttribute('data-mention-character-id', characterId!)

  // ── 10. 重新关联：只点人物块改选「老周」，mention 仍是未知引用 ─────────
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

  // ── 11. UI 删除临时集：行级绑定 + 落库门 + reload 验证 ──────────────────
  // 删除前先等前面的待写更新过防抖窗口（500ms）并真正落库：连续两次读取
  // updates 计数一致才算稳定，两次读取间隔必须大于防抖窗口（700ms），否则
  // 可能在计时器触发前就误判为「已稳定」，把在途 flush 当成删除的落库证据。
  // 删除后必须看到计数增长，否则只是 UI 回退而 server 文档里这一集还在。
  const settleUpdateCount = async (): Promise<number> => {
    let previous = -1
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const current = await updateCount()
      if (current >= 0 && current === previous) return current
      previous = current
      await page.waitForTimeout(700)
    }
    return previous
  }
  const baselineUpdates = await settleUpdateCount()
  expect(baselineUpdates).toBeGreaterThanOrEqual(0)
  const tempEpisodeTitle = (
    await page.getByTestId(`episode-item-${episodeId}`).innerText()
  ).trim()
  expect(tempEpisodeTitle).not.toBe('')
  // 绑定到本集的行，而不是 `.last()`：提交后的代码按 id 顺序排列集，临时集
  // 不保证在末尾。
  const tempRow = page.getByTestId(`episode-item-${episodeId}`).locator('xpath=..')
  await tempRow.getByTestId('episode-menu').click()
  await page.getByRole('menuitem', { name: '删除本集' }).click()
  const deleteDialog = page.getByTestId('episode-delete-dialog')
  await expect(deleteDialog).toBeVisible()
  await expect(deleteDialog).toContainText(tempEpisodeTitle)
  await page.getByTestId('episode-delete-confirm').click()
  await expect(page).toHaveURL(/#\/scripts\/workspace_dreamloom\/episodes\/episode_001$/)
  await expect(page.getByTestId('script-view')).toBeVisible()

  // 落库门：删除这一笔更新确实写进了 server 文档。
  await expect
    .poll(async () => updateCount(), { timeout: 10_000 })
    .toBeGreaterThan(baselineUpdates)

  // 从 server 重新拉取整个文档：若删除没落库，临时集会在这里复活。
  await page.reload()
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page).toHaveURL(/#\/scripts\/workspace_dreamloom\/episodes\/episode_001$/)
  // 集列表已渲染（避免「列表还没挂载就当临时集已消失」的假通过）。
  await expect(page.getByTestId('episode-item-episode_001')).toBeVisible()
  await expect(page.getByTestId(`episode-item-${episodeId}`)).toHaveCount(0)

  // ── 12. 无残留：reload 后的 episode_001 回到本 spec 开始前的状态 ────────
  await expect(page.locator('.dl-scene-heading').first()).toBeVisible()
  // 人物块 / 对白数量回到基线（app-flow 若通过会先给 episode_001 追加一场戏、
  // 一个「测试角色」块和一条台词，因此这里不能硬编码 2：硬编码会在 app-flow
  // 通过的全量运行里误红）。单独跑本 spec 时基线就是播种的 2 条人物块和 2 条
  // 对白；两条播种的「林萧」人物块必须原样还在，且本 spec 的角色名不能残留。
  await expect(page.locator('.dl-character-cue').filter({ hasText: '林萧' })).toHaveCount(2)
  await expect(page.locator('.dl-character-cue')).toHaveCount(sharedCueCount)
  await expect(page.locator('[data-block-type="dialogue"]')).toHaveCount(sharedDialogueCount)
  // `老周` 只出现在被删的临时集里（重新关联目标），把它放进过滤会把跨 spec
  // 的播种状态也绑进来，因此只查本 spec 创建/改名的角色。
  await expect(
    page.locator('.dl-character-cue').filter({ hasText: /生命周期角色|改名后角色/ }),
  ).toHaveCount(0)
  await expect(page.locator('.dl-character-mention')).toHaveCount(0)
  await expect(page.getByText('这句台词必须保留。')).toHaveCount(0)
  await expect(
    page.locator('[data-block-type="dialogue"]').filter({ hasText: '我被跟踪了。' }),
  ).toHaveCount(1)
  await expect(
    page.locator('[data-block-type="dialogue"]').filter({ hasText: '再会。' }),
  ).toHaveCount(1)
  // 首条 action 保持原样（00-persistence 追加的标记文本之外不新增内容），
  // 尤其不能出现 mention 子节点。
  const firstAction = page.locator('[data-block-type="action"]').first()
  await expect(firstAction).toContainText('雨水顺着铁皮屋顶滴落')
  await expect(firstAction.locator('.dl-character-mention')).toHaveCount(0)
})
