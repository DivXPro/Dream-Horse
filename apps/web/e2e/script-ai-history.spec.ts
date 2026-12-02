import { expect, test } from '@playwright/test'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

/**
 * 端到端验收:选区 AI 编辑 + 剧本变更历史(设计文档 `docs/superpowers/specs/
 * 2026-11-13-ai-assisted-script-editing-design.md` §1 / §2 / §4 / §6)。
 *
 * 分两组:
 *
 * - 确定性组(不需要模型):手写改动进历史批次 → 历史 tab 的桶/批次列表 →
 *   选中桶后中间区变成只读版本预览并显示字符级 diff → 「返回编辑」回到活编辑器;尺度切换
 *   5 分钟 / 15 分钟 / 1 小时 / 天 重新聚合而不丢批次、不崩;正文选区浮条
 *   带快捷动作与语气二级菜单,点别处收起。
 * - 模型组(必须已配置 provider,用 `E2E_LLM` 开):选中台词 → 精简 → proposal
 *   快捷动作的编辑器内 diff 审批;自定义选区经 Agent 改写入库 + 信息流变更卡 →
 *   「显示变更」进只读 diff → 点剧本退出;变更卡「回退」把正文还原。
 *
 * 数据:本 spec 只往播种剧集的第一个 dialogue 块追加带 runId 的标记文本
 * (播种内容由 globalSetup 服务端写入,不在历史里,所以版本预览能区分
 * 「本期之前的内容」和「本 run 写的字」)。不改写播种块以外的结构。
 */

const DRAMA_ID = 'dreamloom'
/** 本次运行的唯一标记:历史预览里必须能看到它,并作为 diff 的新增段出现。 */
const MARKER = `端到端标记${Math.random().toString(36).slice(2, 8)}`

type BatchSummary = {
  id: string
  episodeId: string
  source: 'manual' | 'quick-action' | 'agent' | 'revert'
  startedAt: number
  blockCount: number
}

/** 服务端已落库的批次(`GET /history/batches`);历史 tab 读的就是它。 */
async function serverBatches(
  request: APIRequestContext,
  episodeId: string,
): Promise<BatchSummary[]> {
  const response = await request.get(
    `/api/dramas/${DRAMA_ID}/history/batches?episodeId=${encodeURIComponent(episodeId)}`,
  )
  if (!response.ok()) throw new Error(`GET history batches failed: ${response.status()}`)
  return ((await response.json()) as { batches: BatchSummary[] }).batches
}

/**
 * 落库门:recorder 按 2s 空闲合并成批后 POST。历史 tab 只在 session 变化时
 * 重拉一次批次列表,所以必须先在 server 端看到新批次,再打开历史 tab。
 */
async function waitForNewBatch(
  request: APIRequestContext,
  episodeId: string,
  baseline: number,
): Promise<void> {
  await expect
    .poll(async () => (await serverBatches(request, episodeId)).length, {
      timeout: 20_000,
      intervals: [500],
    })
    .toBeGreaterThan(baseline)
}

/** 打开写作视图(默认落在该剧目的第一集)。 */
async function openScript(page: Page): Promise<void> {
  await page.goto(`/#/dramas/${DRAMA_ID}`)
  await expect(page.getByTestId('script-view')).toBeVisible()
  await expect(page.getByTestId('dl-script-editor')).toBeVisible()
}

/** 侧栏当前集:`aria-current="page"` 的那一条。 */
async function activeEpisodeId(page: Page): Promise<string> {
  const item = page.locator('[data-testid^="episode-item-"][aria-current="page"]').first()
  await expect(item).toBeVisible()
  const testId = await item.getAttribute('data-testid')
  const episodeId = (testId ?? '').replace('episode-item-', '')
  expect(episodeId).not.toBe('')
  return episodeId
}

/** 剧本里真正被改写的 prose 块;历史的输入写第一个 dialogue,模型改写另用 action 块。 */
function proseBlock(page: Page, type: 'action' | 'dialogue'): Locator {
  return page.locator(`[data-block-type="${type}"]`).first()
}

/**
 * 在块首写入文本。(真实键盘输入,走 session 的本地写入。)
 * 不带 `End`/`Shift+End`:这个编辑器里 End 不移动光标、`Shift+End` 会把选区一直
 * 拉到文末(实测),所以「定位 → 输入/扩选」只用经过验证的 `Home` + 方向键。
 */
async function typeIntoBlock(page: Page, block: Locator, text: string): Promise<void> {
  await block.click()
  await page.keyboard.press('Home')
  await page.keyboard.type(text)
  await expect(block).toContainText(text)
}

/** 从块首向右扩选 `chars` 个字符(单块内的非空选区)。 */
async function selectFromBlockStart(page: Page, block: Locator, chars: number): Promise<void> {
  await block.click()
  await page.keyboard.press('Home')
  for (let index = 0; index < chars; index += 1) await page.keyboard.press('Shift+ArrowRight')
  await expect(page.getByTestId('dl-selection-bar')).toBeVisible()
}

/** 右栏历史 tab 的开关按钮(aria-label 即 tab 文案)。 */
function historyTabButton(page: Page): Locator {
  return page.getByTestId('script-right-action-history')
}

/** 历史 tab 里的桶行(每个时间桶一条)。 */
function bucketRows(page: Page): Locator {
  return page.getByTestId('dl-history-version')
}

/** 时间卡片里的修改者/来源摘要:同一来源只出现一次。 */
function sourceRows(page: Page): Locator {
  return page.getByTestId('dl-history-source')
}

/**
 * 中间区的只读版本预览(ScriptEditor 以 `lease={null}` 挂载)。可编辑性落在
 * ProseMirror 根节点上:块内还有别的 `contenteditable="false"` 装饰节点
 * (结构化标题、拖拽把手),所以断言必须锁定 `.ProseMirror` 本身。
 */
function previewEditor(page: Page): Locator {
  return page
    .getByTestId('script-history-preview')
    .locator('[data-testid="dl-script-editor"] .ProseMirror')
}

/** 活编辑器只在允许写入时是 `contenteditable="true"`。 */
function liveEditor(page: Page): Locator {
  return page
    .getByTestId('script-view')
    .locator('[data-testid="dl-script-editor"] .ProseMirror[contenteditable="true"]')
}

/** 历史面板的尺度切换器;选项顺序即 `HISTORY_SCALES`(5m / 15m / 1h / day)。 */
function scaleOption(page: Page, scale: '5m' | '15m' | '1h' | 'day'): Locator {
  return page.getByTestId(`dl-history-scale-${scale}`)
}

test.describe('script AI editing and history', () => {
  test('script AI: 手动输入进历史,选中版本是带 diff 的只读预览,返回编辑回到活编辑器', async ({
    page,
    request,
  }) => {
    await openScript(page)
    const episodeId = await activeEpisodeId(page)
    const dialogue = proseBlock(page, 'dialogue')
    await expect(dialogue).toHaveCount(1)

    const baseline = (await serverBatches(request, episodeId)).length
    await typeIntoBlock(page, dialogue, MARKER)
    await waitForNewBatch(request, episodeId, baseline)
    const batches = await serverBatches(request, episodeId)
    expect(batches.length).toBeGreaterThan(baseline)

    // ── 历史上出现这一笔 ────────────────────────────────────────────────
    await historyTabButton(page).click()
    await expect(page.getByTestId('dl-history-panel')).toBeVisible()
    await expect(bucketRows(page).first()).toBeVisible()
    // 卡片只保留时间;详情与变更次数要等箭头展开后才渲染。
    await expect(page.getByTestId('dl-history-details')).toHaveCount(0)
    // 上报全部成功:不该出现「记录不完整」横幅。
    await expect(page.getByTestId('dl-history-incomplete')).toHaveCount(0)

    // ── 选中最新版本 → 只读重建预览 ─────────────────────────────────────
    const selectedBucket = bucketRows(page).last()
    await selectedBucket.click()
    await expect(selectedBucket).toHaveAttribute('aria-current', 'true')
    await expect(previewEditor(page)).toHaveAttribute('contenteditable', 'false', {
      timeout: 15_000,
    })
    // 预览是选中桶结束时的整集:本 run 写的标记在里面,并与桶开始时的
    // 版本做字符级 diff。播种内容(早于历史)照旧在。
    await expect(previewEditor(page)).toContainText(MARKER)
    await expect(previewEditor(page).locator('.dl-diff-insert').first()).toBeVisible()
    await expect(previewEditor(page).locator('.dl-scene-heading').first()).toBeVisible()

    // ── 返回编辑:回到活编辑器,本 run 的字还在 ─────────────────────────
    await page.getByTestId('script-history-preview-back').click()
    await expect(page.getByTestId('script-history-preview')).toHaveCount(0)
    await expect(liveEditor(page)).toBeVisible()
    await expect(proseBlock(page, 'dialogue')).toContainText(MARKER)
  })

  test('script AI: 历史按时间归并卡片,尺度切换后预览不崩', async ({ page, request }) => {
    await openScript(page)
    const episodeId = await activeEpisodeId(page)
    const dialogue = proseBlock(page, 'dialogue')

    const baseline = (await serverBatches(request, episodeId)).length
    await typeIntoBlock(page, dialogue, MARKER)
    await waitForNewBatch(request, episodeId, baseline)
    const batches = await serverBatches(request, episodeId)

    await historyTabButton(page).click()
    await expect(bucketRows(page).first()).toBeVisible()
    expect(await bucketRows(page).count()).toBeLessThanOrEqual(batches.length)
    expect(await sourceRows(page).count()).toBeGreaterThanOrEqual(1)
    // 选中最新的桶,后面的尺度切换都发生在「预览已经打开」的状态下。
    await bucketRows(page).last().click()
    await expect(previewEditor(page)).toHaveAttribute('contenteditable', 'false', {
      timeout: 15_000,
    })

    const bucketLabel = (): Locator => bucketRows(page).first().locator('span').first()
    const countBuckets = async (): Promise<number> => bucketRows(page).count()
    // 从 5m 依次切到 15m / 1h / day:每一档都只可能合并桶,不会拆细。
    const scaleIndexes = ['15m', '1h', 'day'] as const

    const timeBucketCount = await countBuckets()
    expect(timeBucketCount).toBeGreaterThanOrEqual(1)
    // 时间尺度(除「天」)的桶标签带时分。
    expect(await bucketLabel().innerText()).toMatch(/\d{1,2}:\d{2}/)

    let previous = timeBucketCount
    for (const scale of scaleIndexes) {
      const trigger = page.getByTestId('dl-history-scale')
      if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
      await scaleOption(page, scale).click()
      await expect(page.getByTestId('dl-history-scale')).toHaveAttribute('data-scale', scale)
      await expect(bucketRows(page).first()).toBeVisible()

      const buckets = await countBuckets()
      // 尺度只会变粗:合并桶不增加行数。
      expect(buckets).toBeLessThanOrEqual(previous)
      expect(buckets).toBeGreaterThanOrEqual(1)
      previous = buckets

      // 卡片始终只展示时间,展开前不渲染任何变动明细。
      await expect(page.getByTestId('dl-history-details')).toHaveCount(0)

      const label = await bucketLabel().innerText()
      if (scale === 'day') {
        // 天桶只标日期(固定 24h 宽,不做时分)。
        expect(label).not.toMatch(/\d{1,2}:\d{2}/)
        expect(label.trim()).not.toBe('')
      } else {
        expect(label).toMatch(/\d{1,2}:\d{2}/)
      }

      // 重新聚合不该把中间区打回空白/报错。
      await expect(page.getByTestId('script-history-preview')).toBeVisible()
      await expect(page.getByTestId('script-history-preview-error')).toHaveCount(0)
      await expect(previewEditor(page)).toHaveAttribute('contenteditable', 'false')
    }
  })

  test('script AI: 选区浮条提供内联指令、润色/精简与 More 菜单', async ({ page }) => {
    await openScript(page)
    const action = proseBlock(page, 'action')
    const bar = page.getByTestId('dl-selection-bar')

    // 只选中块内前三个字:不是整块、不跨块 → 改写入口可用。
    await selectFromBlockStart(page, action, 3)
    await expect(bar).toHaveAttribute('role', 'toolbar')
    await expect(page.getByTestId('dl-selection-prompt')).toBeVisible()
    const trigger = page.getByTestId('dl-selection-action-more')
    await expect(page.getByTestId('dl-selection-action-polish')).toBeVisible()
    await expect(page.getByTestId('dl-selection-action-tighten')).toBeVisible()
    await expect(trigger).toBeVisible()
    // 次要动作和会话式编辑只留在 More 菜单里。
    for (const flat of ['expand', 'tone', 'translate', 'custom']) {
      await expect(page.getByTestId(`dl-selection-action-${flat}`)).toHaveCount(0)
    }

    // More:剩余改写动作 + 语气预设 + 会话式编辑;开/关都不抢走编辑器选区。
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true')
    for (const item of [
      'expand',
      'translate',
      'restrained',
      'intense',
      'colloquial',
      'literary',
      'custom',
    ]) {
      await expect(page.getByTestId(`dl-selection-menu-${item}`)).toBeVisible()
    }
    await trigger.click()
    await expect(page.getByTestId('dl-selection-menu')).toHaveCount(0)
    await expect(bar).toBeVisible()

    // 选区塌成光标 → 浮条收起(点正文别处)。
    await action.click()
    await expect(bar).toHaveCount(0)
  })

  test('script AI: 自定义选区经 Agent 改写并在信息流查看 diff', async ({
    page,
  }) => {
    test.skip(
      !process.env.E2E_LLM,
      'needs a configured LLM provider: POST /script/rewrite answers PROVIDER_NOT_CONFIGURED without one',
    )
    await openScript(page)
    // 信息流开着,变更卡就长在它里面。
    await page.getByRole('button', { name: /^(梦马|DreamHorse)$/ }).click()
    await expect(page.getByTestId('pi-panel')).toBeVisible()

    const action = proseBlock(page, 'action')
    const before = (await action.innerText()).trim()
    // 从块首扩选到句子尾部(留两字余量,绝不跨块)。
    await selectFromBlockStart(page, action, Math.max(2, before.length - 2))
    await page
      .getByTestId('dl-selection-prompt')
      .fill('把选中的文字改得更克制,只改选区,不要动选区外的文字')
    await page.getByTestId('dl-selection-send').click()

    // 自定义选区走 Agent:编辑器里不出现 proposal/审批条。
    await expect(page.getByTestId('dl-rewrite-gate')).toHaveCount(0)
    await expect(action).not.toHaveText(before, { timeout: 60_000 })

    const transcript = page.getByTestId('dl-message-scroll')
    const card = transcript.getByTestId('dl-change-card').last()
    await expect(card).toBeVisible({ timeout: 30_000 })
    // 摘要 = 「N 个块 · 指令 · 时间」;界面语言随浏览器,所以只断言「计数 + 块」
    // 这条与语言无关的形状。
    await expect(card.getByTestId('dl-change-summary')).toContainText(/\d+ (个块|blocks?)/)

    // 显示变更 → 活编辑器只读 + 字符级 diff;卡片同步切成「隐藏变更」。
    await card.getByTestId('dl-change-show').click()
    await expect(card.getByTestId('dl-change-show')).toHaveAttribute('aria-pressed', 'true')
    const editor = page.getByTestId('dl-script-editor').locator('.ProseMirror')
    await expect(editor).toHaveAttribute('contenteditable', 'false', { timeout: 15_000 })
    await expect(page.locator('.dl-diff-insert, .dl-diff-delete').first()).toBeVisible({
      timeout: 15_000,
    })

    // 点剧本即退出 diff:装饰清空,编辑器恢复可写。
    await proseBlock(page, 'action').click({ position: { x: 6, y: 6 } })
    await expect(editor).toHaveAttribute('contenteditable', 'true', { timeout: 15_000 })
    await expect(page.locator('.dl-diff-insert, .dl-diff-delete')).toHaveCount(0)
  })

  test('script AI: Agent 变更卡按 LIFO 回退并还原正文', async ({ page }) => {
    test.skip(
      !process.env.E2E_LLM,
      'needs a configured LLM provider: POST /script/rewrite answers PROVIDER_NOT_CONFIGURED without one',
    )
    await openScript(page)
    await page.getByRole('button', { name: /^(梦马|DreamHorse)$/ }).click()
    await expect(page.getByTestId('pi-panel')).toBeVisible()

    const action = proseBlock(page, 'action')
    // 上一张卡可能已经把这块改过一次:基线取「本次改写前」的实际正文。
    const before = (await action.innerText()).trim()
    await selectFromBlockStart(page, action, Math.max(2, before.length - 2))
    await page
      .getByTestId('dl-selection-prompt')
      .fill('只把选中的文字改得更简洁,保留选区外内容')
    await page.getByTestId('dl-selection-send').click()
    await expect(action).not.toHaveText(before, { timeout: 60_000 })

    const card = page.getByTestId('dl-message-scroll').getByTestId('dl-change-card').last()
    await expect(card).toBeVisible({ timeout: 30_000 })
    const revertButton = card.getByTestId('dl-change-revert')
    await expect(revertButton).toBeEnabled()
    const revertLabel = await revertButton.getAttribute('aria-label')
    await revertButton.click()

    await expect(action).toHaveText(before, { timeout: 15_000 })
    // 回退成功 = 按钮就地锁定(回退本身是新批次,不能被复用)。
    await expect(revertButton).toBeDisabled()
    await expect(revertButton).not.toHaveAttribute('aria-label', revertLabel ?? '')
    await expect(card.getByTestId('dl-change-show')).toBeDisabled()
  })
})
