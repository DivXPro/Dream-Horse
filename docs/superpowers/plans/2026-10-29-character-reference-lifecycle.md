# 人物引用改名与删除同步 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让人物块、`@人物`、块转换和纯文本导出在人物改名后使用最新名字，并在人物删除后保留引用、统一显示“未知角色”。

**Architecture:** 人物字典是已关联人物名字的唯一事实来源。新增一个共享的名字解析函数，人物块和 mention 通过字典订阅即时刷新；`characterCue.text` 仅保留为原始输入，不再覆盖有效 ID 对应的字典名字。删除只删人物档案，不级联修改剧本。

**Tech Stack:** TypeScript、React 19、Tiptap 3、Vitest、Testing Library、Playwright、pnpm workspace。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-29-character-reference-lifecycle-design.md`。
- 已关联人物：字典命中时显示最新名字，字典未命中时显示“未知角色”；禁止回退到旧 `text`。
- 不修改 `CharacterCueNodeSchema`，不做数据迁移，不在改名或删除时批量改写剧本。
- 不修改服务端实体路由、存储协议和写操作边界。
- `renderEpisodeText(episode, format, config, dictionary)` 的第四个参数为必填，防止调用方漏传字典。
- 使用项目现有测试与组件模式，不新增依赖。
- 工作区已有其他未提交改动；只暂存本任务明确列出的文件，不还原或混入用户改动。

---

### Task 1: 统一人物块与 `@人物` 的改名、删除显示

**Files:**
- Create: `packages/script-react/src/extensions/character-name.ts`
- Modify: `packages/script-react/src/extensions/CharacterCueView.tsx`
- Modify: `packages/script-react/src/extensions/character-mention.tsx`
- Test: `packages/script-react/src/test/heading-editor.test.tsx`
- Test: `packages/script-react/src/test/character-mention.test.tsx`

**Interfaces:**
- Consumes: `EntityDictionary`、`CharacterId`、`createMemoryEntityStore`（均为 `@dreamloom/script-core` 现有导出）。
- Produces: `resolveCharacterName(dictionary: EntityDictionary | undefined, characterId: CharacterId): string` 和 `UNKNOWN_CHARACTER_NAME = '未知角色'`，供 Task 2、Task 3 复用。

- [ ] **Step 1: 让人物块测试使用可删除的内存 EntityStore，并写改名/删除失败测试**

在 `heading-editor.test.tsx` 的 core 导入中加入 `createMemoryEntityStore`，把 `createEditor()` 里的 `createMemoryEntityDictionary(...)` 换成 `createMemoryEntityStore(...)`。保留返回名 `dictionary`，现有测试继续通过同一对象调用 `upsertCharacter`，新测试可调用 `deleteCharacter`。

在文件中新增：

```tsx
it('re-renders every character cue with the latest dictionary name after rename', async () => {
  const { dictionary, editor } = createEditor()
  await nextTick()
  const cues = () =>
    Array.from(editor.view.dom.querySelectorAll('.dl-character-cue .dl-heading-segment'))
  expect(cues().map((cue) => cue.textContent)).toEqual(['林萧', '林萧'])

  act(() => {
    dictionary.upsertCharacter({
      id: 'character_001',
      name: '萧林',
      color: 'amber',
      createdAt: 0,
    })
  })
  await nextTick()

  expect(cues().map((cue) => cue.textContent)).toEqual(['萧林', '萧林'])
  editor.destroy()
})

it('keeps the cue and dialogue but shows an unknown character after deletion', async () => {
  const { dictionary, editor } = createEditor()
  await nextTick()

  act(() => {
    dictionary.deleteCharacter('character_001')
  })
  await nextTick()

  const cues = Array.from(
    editor.view.dom.querySelectorAll('.dl-character-cue .dl-heading-segment'),
  )
  expect(cues.map((cue) => cue.textContent)).toEqual(['未知角色', '未知角色'])
  expect(
    Array.from(editor.view.dom.querySelectorAll('[data-block-type="dialogue"]')).map(
      (dialogue) => dialogue.textContent,
    ),
  ).toEqual(['我被跟踪了。', '再会。'])
  editor.destroy()
})
```

- [ ] **Step 2: 为 `@人物` 写“已存在引用被删除”失败测试**

在 `character-mention.test.tsx` 中同样把测试编辑器的字典改为 `createMemoryEntityStore(seedFeatureFilmEntities())`，并加入 core 导入。新增：

```tsx
it('keeps the mention atom and shows an unknown character after deletion', async () => {
  const { dictionary, editor } = createEditor()
  await nextTick()
  cursorToBlockEnd(editor, 'action')
  act(() => {
    editor.commands.insertContent({
      type: 'characterMention',
      attrs: { characterId: 'character_001' },
    })
  })
  await nextTick()
  expect(editor.view.dom.querySelector('.dl-character-mention')?.textContent).toBe('林萧')

  act(() => {
    dictionary.deleteCharacter('character_001')
  })
  await nextTick()

  const mention = editor.view.dom.querySelector('.dl-character-mention')
  expect(mention?.textContent).toBe('未知角色')
  expect(mention?.getAttribute('data-mention-character-id')).toBe('character_001')
  editor.destroy()
})
```

- [ ] **Step 3: 运行测试，确认因人物块旧文本和缺少订阅而失败**

Run:

```bash
npx vitest run --project script-react packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/character-mention.test.tsx
```

Expected: 新增人物块改名测试 FAIL（仍为“林萧”）；人物块删除测试 FAIL（仍显示旧名）。mention 删除测试可作为现有行为对照，应 PASS。

- [ ] **Step 4: 新增共享解析函数**

创建 `packages/script-react/src/extensions/character-name.ts`：

```ts
import type { CharacterId, EntityDictionary } from '@dreamloom/script-core'

export const UNKNOWN_CHARACTER_NAME = '未知角色'

export function resolveCharacterName(
  dictionary: EntityDictionary | undefined,
  characterId: CharacterId,
): string {
  return dictionary?.getCharacter(characterId)?.name ?? UNKNOWN_CHARACTER_NAME
}
```

- [ ] **Step 5: 人物块按 ID 解析并订阅字典**

在 `CharacterCueView.tsx` 导入 `resolveCharacterName`。沿用现有 session/doc 订阅模式新增：

```tsx
const [, setDictionaryTick] = useState(0)
useEffect(() => {
  if (!dictionary) return
  return dictionary.subscribe(() => setDictionaryTick((tick) => tick + 1))
}, [dictionary])
```

将名字计算替换为：

```tsx
const characterId = node.attrs.characterId as CharacterId | null
const name = characterId
  ? resolveCharacterName(dictionary, characterId)
  : node.textContent
```

不要保留 `node.textContent || ...`，否则删除人物后会重新显示旧名字。

- [ ] **Step 6: mention 复用同一解析函数**

在 `character-mention.tsx` 导入 `resolveCharacterName`，把：

```tsx
const name = character?.name ?? '未知角色'
```

替换为：

```tsx
const name = resolveCharacterName(dictionary, characterId)
```

保留现有 `character` 查询和订阅，因为颜色与卡片仍使用人物记录。

- [ ] **Step 7: 运行 Task 1 测试并提交**

Run:

```bash
npx vitest run --project script-react packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/character-mention.test.tsx
```

Expected: 两个文件全部 PASS。

```bash
git add packages/script-react/src/extensions/character-name.ts packages/script-react/src/extensions/CharacterCueView.tsx packages/script-react/src/extensions/character-mention.tsx packages/script-react/src/test/heading-editor.test.tsx packages/script-react/src/test/character-mention.test.tsx
git commit -m "fix(script): sync character references with dictionary"
```

---

### Task 2: 块格式转换使用最新人物名

**Files:**
- Modify: `packages/script-react/src/extensions/block-convert.ts`
- Test: `packages/script-react/src/test/block-convert.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `resolveCharacterName`。
- Produces: `resolvedBlockText(node, dictionary)` 对 `characterCue` 返回字典最新名字或“未知角色”；未关联块仍保留原文本。

- [ ] **Step 1: 写人物块转 prose 的改名/删除失败测试**

把 `block-convert.test.ts` 的测试字典改为 `createMemoryEntityStore`，然后加入：

```ts
it('characterCue → action uses the latest dictionary name after rename', async () => {
  const { dictionary, editor } = createEditor()
  await nextTick()
  dictionary.upsertCharacter({
    id: 'character_001',
    name: '萧林',
    color: 'amber',
    createdAt: 0,
  })
  const index = blocks(editor).findIndex((block) => block.node.attrs.blockId === 'block_003')

  selectBlocks(editor, index, index)
  editor.commands.convertBlocksToFormat('action')
  await nextTick()

  expect(editor.state.doc.child(index).textContent).toBe('萧林')
  editor.destroy()
})

it('characterCue → action renders an unknown character after deletion', async () => {
  const { dictionary, editor } = createEditor()
  await nextTick()
  dictionary.deleteCharacter('character_001')
  const index = blocks(editor).findIndex((block) => block.node.attrs.blockId === 'block_003')

  selectBlocks(editor, index, index)
  editor.commands.convertBlocksToFormat('action')
  await nextTick()

  expect(editor.state.doc.child(index).textContent).toBe('未知角色')
  editor.destroy()
})
```

- [ ] **Step 2: 运行测试并确认仍输出旧 `text`**

Run:

```bash
npx vitest run --project script-react packages/script-react/src/test/block-convert.test.ts
```

Expected: 两个新增测试 FAIL，实际值均为“林萧”。

- [ ] **Step 3: 在 `resolvedBlockText` 中优先解析人物块**

在 `block-convert.ts` 导入 `CharacterId` 类型和 `resolveCharacterName`，在 `node.forEach` 前加入：

```ts
if (node.type.name === 'characterCue') {
  const characterId = node.attrs.characterId as CharacterId | null
  return characterId ? resolveCharacterName(dictionary, characterId) : node.textContent
}
```

保留 prose 中 mention 的现有遍历逻辑；也可把 mention 分支改为调用 `resolveCharacterName`，确保“未知角色”只有一份定义。

- [ ] **Step 4: 运行测试并提交**

Run:

```bash
npx vitest run --project script-react packages/script-react/src/test/block-convert.test.ts
```

Expected: 全部 PASS。

```bash
git add packages/script-react/src/extensions/block-convert.ts packages/script-react/src/test/block-convert.test.ts
git commit -m "fix(script): resolve character names during block conversion"
```

---

### Task 3: 纯文本导出使用人物字典

**Files:**
- Modify: `packages/script-react/src/editor/format.ts`
- Modify: `packages/script-react/src/test/format.test.ts`
- Modify: `apps/web/src/components/ScriptInfoPanel.tsx`
- Modify: `packages/script-react/playground/src/scenarios.tsx`

**Interfaces:**
- Consumes: Task 1 的 `resolveCharacterName`。
- Produces: `renderEpisodeText(episode: EpisodeSnapshot, format: ScriptFormat, config: ScriptFormatConfig, dictionary: EntityDictionary): string`。

- [ ] **Step 1: 写导出改名/删除失败测试**

在 `format.test.ts` 导入 `createMemoryEntityStore` 和 `seedFeatureFilmEntities`，并给现有两个 `renderEpisodeText` 调用传入同一字典作为第四参数。新增：

```ts
it('exports the latest character name and an unknown placeholder after deletion', () => {
  const session = createWorkspaceSession(seedFeatureFilm())
  const dictionary = createMemoryEntityStore(seedFeatureFilmEntities())
  const episode = session.exportSnapshot().episodes.episode_001!

  dictionary.upsertCharacter({
    id: 'character_001',
    name: '萧林',
    color: 'amber',
    createdAt: 0,
  })
  expect(renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)).toContain(
    '萧林',
  )

  dictionary.deleteCharacter('character_001')
  const exported = renderEpisodeText(episode, 'hollywood', DEFAULT_FORMAT_CONFIG, dictionary)
  expect(exported).toContain('未知角色')
  expect(exported).toContain('我被跟踪了。')
  expect(exported).toContain('再会。')
})
```

- [ ] **Step 2: 运行测试，确认签名或导出内容不符合要求**

Run:

```bash
npx vitest run --project script-react packages/script-react/src/test/format.test.ts
```

Expected: 在修改实现前测试编译失败（当前函数只有三个参数），或加入临时兼容调用时导出名断言 FAIL；不要为通过测试而保留三参数旧签名。

- [ ] **Step 3: 修改导出函数及所有调用方**

在 `format.ts` 导入 `EntityDictionary` 类型和 `resolveCharacterName`，将签名改为：

```ts
export function renderEpisodeText(
  episode: EpisodeSnapshot,
  format: ScriptFormat,
  config: ScriptFormatConfig,
  dictionary: EntityDictionary,
): string {
```

将人物块分支改为：

```ts
} else if (block.type === 'characterCue') {
  const name = block.characterId
    ? resolveCharacterName(dictionary, block.characterId)
    : block.text
  lines.push(renderCharacterCueText(name, format))
}
```

在 `ScriptInfoPanel.tsx` 从 `useAppRuntime()` 同时取出 `entityStore`，调用：

```ts
const text = renderEpisodeText(episode, format, config, entityStore)
```

在 Playground 中给 `FormatConfigPanel` 增加 `dictionary: EntityDictionary` prop，导出预览调用：

```tsx
renderEpisodeText(episode, 'hollywood', config, dictionary)
```

并把 `FeatureFilmScenario` 的 JSX 改为：

```tsx
<FormatConfigPanel session={session} dictionary={dictionary} />
```

- [ ] **Step 4: 全量搜索调用并运行测试、类型检查**

Run:

```bash
npx vitest run --project script-react packages/script-react/src/test/format.test.ts
pnpm --filter @dreamloom/script-react lint
pnpm --filter @dreamloom/web lint
```

Expected: 测试 PASS，两个 TypeScript 检查无错误。另用 Grep 搜索 `renderEpisodeText(`，源代码中的每个调用都传四个参数；历史 `docs/` 记录不改。

- [ ] **Step 5: 提交**

```bash
git add packages/script-react/src/editor/format.ts packages/script-react/src/test/format.test.ts packages/script-react/playground/src/scenarios.tsx apps/web/src/components/ScriptInfoPanel.tsx
git commit -m "fix(script): resolve character names in text export"
```

---

### Task 4: 真实应用端到端验证与全量回归

**Files:**
- Create: `apps/web/e2e/character-reference-lifecycle.spec.ts`

**Interfaces:**
- Consumes: Tasks 1–3 的完整行为，以及现有 Playwright app fixture、人物抽屉、人物选择器、mention 和导出按钮。
- Produces: 一条独立使用“生命周期角色”的端到端测试，不修改其他 spec 的共享人物数据。

- [ ] **Step 1: 添加真实 HTTP 应用流程测试**

创建 spec，完整覆盖建人物、人物块、`@人物`、改名、导出、删除和重新关联：

```ts
import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

test('人物引用生命周期：改名同步、删除保留未知引用、重新关联', async ({ page }) => {
  await page.goto('/#/scripts/workspace_dreamloom/characters')
  await page.getByRole('button', { name: '新建角色' }).click()
  const drawer = page.getByTestId('entity-edit-drawer')
  await page.getByLabel('角色名称').fill('生命周期角色')
  await drawer.getByRole('button', { name: '保存' }).click()

  await page.getByRole('button', { name: '写作', exact: true }).click()
  await page.locator('[data-block-type="dialogue"]').last().click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await page.locator('.dl-option-popup .dl-option-item')
    .filter({ hasText: /^生命周期角色$/ })
    .click()
  const cue = page.locator('.dl-character-cue').last()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('生命周期角色')

  await page.keyboard.type('这句台词必须保留。')
  await page.keyboard.press('Enter')
  await page.keyboard.type('@生命周期')
  await expect(page.locator('.dl-mention-popup')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.locator('.dl-character-mention').last()).toHaveText('生命周期角色')

  await page.getByRole('button', { name: /人物/ }).click()
  const originalCard = page.locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '生命周期角色' })
  await originalCard.getByRole('button', { name: '编辑' }).click()
  await page.getByLabel('角色名称').fill('改名后角色')
  await drawer.getByRole('button', { name: '保存' }).click()

  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('改名后角色')
  await expect(page.locator('.dl-character-mention').last()).toHaveText('改名后角色')

  const downloadPromise = page.waitForEvent('download')
  await page.getByRole('button', { name: '导出 .txt' }).click()
  const download = await downloadPromise
  const downloadPath = await download.path()
  expect(downloadPath).not.toBeNull()
  const exported = await readFile(downloadPath!, 'utf8')
  expect(exported).toContain('改名后角色')
  expect(exported).not.toContain('生命周期角色')

  await page.getByRole('button', { name: /人物/ }).click()
  const renamedCard = page.locator('[data-testid^="entity-card-"]')
    .filter({ hasText: '改名后角色' })
  await renamedCard.getByRole('button', { name: '编辑' }).click()
  await drawer.getByRole('button', { name: '删除' }).click()
  await page.getByRole('button', { name: '确认删除' }).click()

  await page.getByRole('button', { name: '写作', exact: true }).click()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('未知角色')
  await expect(page.locator('.dl-character-mention').last()).toHaveText('未知角色')
  await expect(page.locator('[data-block-type="dialogue"]').last())
    .toHaveText('这句台词必须保留。')

  await cue.locator('.dl-heading-segment').click()
  await page.locator('.dl-option-popup .dl-option-item')
    .filter({ hasText: /^老周$/ })
    .click()
  await expect(cue.locator('.dl-heading-segment')).toHaveText('老周')
  await expect(page.locator('.dl-character-mention').last()).toHaveText('未知角色')
})
```

如果测试暴露选择器或键盘流转问题，按实际既有组件行为修正测试定位，不得通过绕过 UI 或直接改数据库来制造通过结果。

- [ ] **Step 2: 单独运行端到端测试**

Run:

```bash
pnpm test:e2e:app --grep "人物引用生命周期"
```

Expected: 1 个测试 PASS；改名后人物块、mention 和下载文本均使用新名字，删除后引用保留且台词不丢，人物块可重新关联而 mention 仍保持未知。

- [ ] **Step 3: 运行项目标准验证**

Run:

```bash
pnpm test
pnpm lint
pnpm build
pnpm test:e2e:app
```

Expected: 全部命令退出码为 0。若失败属于本改动，修复后重跑；若怀疑是既有失败，用干净基线对照并明确记录，不得直接宣称通过。

- [ ] **Step 4: 提交端到端覆盖**

```bash
git add apps/web/e2e/character-reference-lifecycle.spec.ts
git commit -m "test(web): cover character reference lifecycle"
```
