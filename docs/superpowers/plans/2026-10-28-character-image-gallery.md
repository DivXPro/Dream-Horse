# 人物卡多图预览切换 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 人物卡预览可在形象图、单人定妆照、三视图之间前后切换，首尾停止且不改变其他单图预览。

**Architecture:** `ImageArea` 接收可选 `previewImages`，内部只维护预览索引，缩略图和卡片 tab 不变。`CharactersView` 按固定顺序提供现有资产，`EntityCardGrid` 在人物形象与服化道入口传递同一列表；未传列表的调用继续使用原单图路径。

**Tech Stack:** React、TypeScript、Lucide、Base UI、Tailwind CSS v4、Testing Library、Vitest、Playwright、pnpm workspace。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-28-character-image-gallery-design.md`。
- 顺序固定为形象图 → 单人定妆照 → 三视图，缺失资产跳过。
- 从点击的图片开始预览；第一张禁用上一张，最后一张禁用下一张，不循环。
- 切换不重播 FLIP，不改变卡片 tab；下载链接对应当前图片，关闭仍返回初始缩略图。
- 未传 `previewImages` 的分镜、场地等调用保持原行为。
- 保留当前工作区已有修改；不自动执行 `git commit`。

---

### Task 1: ImageArea 支持可选多图预览

**Files:**
- Modify: `apps/web/src/components/ImageArea.tsx:1-220`
- Test: `apps/web/test/image-area.test.tsx`

**Interfaces:**
- Consumes: 现有 `imageUrl: string | null`、`alt: string`、FLIP 和下载链接。
- Produces:

```ts
export type ImagePreviewItem = { url: string; alt: string }
// ImageAreaProps 新增：
previewImages?: readonly ImagePreviewItem[]
```

- [ ] **Step 1: 写入多图切换与边界的失败测试**

在 `apps/web/test/image-area.test.tsx` 末尾加入：

```tsx
const previewImages = [
  { url: '/api/assets/avatar', alt: '形象图' },
  { url: '/api/assets/styling', alt: '定妆照' },
  { url: '/api/assets/three-view', alt: '三视图' },
] as const

test('preview starts at the clicked image, navigates both ways, and stops at the boundaries', async () => {
  renderArea({ imageUrl: '/api/assets/styling', alt: '定妆照', previewImages })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  const overlay = await screen.findByTestId('image-preview-overlay')

  expect(within(overlay).getByRole('img', { name: '定妆照' })).toHaveAttribute(
    'src',
    '/api/assets/styling',
  )
  const previous = within(overlay).getByRole('button', { name: '上一张图片' })
  const next = within(overlay).getByRole('button', { name: '下一张图片' })
  expect(previous).toBeEnabled()
  expect(next).toBeEnabled()

  fireEvent.click(next)
  expect(within(overlay).getByRole('img', { name: '三视图' })).toHaveAttribute(
    'src',
    '/api/assets/three-view',
  )
  expect(next).toBeDisabled()
  expect(within(overlay).getByRole('link', { name: '下载图片' })).toHaveAttribute(
    'href',
    '/api/assets/three-view',
  )

  fireEvent.click(previous)
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'ArrowLeft' })
  expect(within(overlay).getByRole('img', { name: '形象图' })).toBeInTheDocument()
  expect(previous).toBeDisabled()
  fireEvent.keyDown(document, { key: 'ArrowLeft' })
  expect(within(overlay).getByRole('img', { name: '形象图' })).toBeInTheDocument()

  fireEvent.keyDown(document, { key: 'ArrowRight' })
  expect(within(overlay).getByRole('img', { name: '定妆照' })).toBeInTheDocument()
  fireEvent.keyDown(document, { key: 'Escape' })
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
})

test('single-image preview has no navigation buttons', () => {
  renderArea({ imageUrl: '/api/assets/avatar', alt: '形象图', previewImages: [previewImages[0]] })
  fireEvent.click(screen.getByRole('button', { name: '预览图片' }))
  expect(screen.queryByRole('button', { name: '上一张图片' })).toBeNull()
  expect(screen.queryByRole('button', { name: '下一张图片' })).toBeNull()
})
```

- [ ] **Step 2: 运行 ImageArea 测试并确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/image-area.test.tsx`

Expected: FAIL；找不到“上一张图片”或“下一张图片”按钮，现有单图测试继续通过。

- [ ] **Step 3: 增加预览列表状态和当前项**

从 `lucide-react` 额外导入 `ChevronLeft`、`ChevronRight`，并在 `ImageAreaProps` 前增加：

```ts
export type ImagePreviewItem = { url: string; alt: string }
```

在 props 中增加：

```ts
  /** Optional ordered gallery used only by the lightbox. */
  previewImages?: readonly ImagePreviewItem[]
```

在函数解构中增加 `previewImages`，随后在状态声明前加入：

```ts
  const gallery = previewImages?.length
    ? previewImages
    : [{ url: imageUrl, alt }]
  const [previewIndex, setPreviewIndex] = useState(0)
  const currentPreview = gallery[previewIndex] ?? gallery[0]!
```

将 `openPreview` 改为：

```ts
  const openPreview = () => {
    if (closing) return
    const index = gallery.findIndex((item) => item.url === imageUrl)
    setPreviewIndex(index >= 0 ? index : 0)
    originRectRef.current = imageRef.current?.getBoundingClientRect() ?? null
    setPreviewOpen(true)
  }
```

增加导航与列表更新处理：

```ts
  const canGoPrevious = previewIndex > 0
  const canGoNext = previewIndex < gallery.length - 1
  const goPrevious = () => {
    if (canGoPrevious) setPreviewIndex((index) => index - 1)
  }
  const goNext = () => {
    if (canGoNext) setPreviewIndex((index) => index + 1)
  }

  useEffect(() => {
    if (!previewOpen) return
    setPreviewIndex((index) => {
      const currentUrl = gallery[index]?.url
      if (currentUrl && gallery.some((item) => item.url === currentUrl)) return index
      const fallback = gallery.findIndex((item) => item.url === imageUrl)
      return fallback >= 0 ? fallback : 0
    })
  }, [previewImages, imageUrl, previewOpen])
```

在现有 Escape 键盘监听中，于 Escape 分支后加入：

```ts
      if (event.key === 'ArrowLeft') goPrevious()
      if (event.key === 'ArrowRight') goNext()
```

- [ ] **Step 4: 让预览使用当前项并加入边界按钮**

将 overlay 的 dialog `aria-label`、预览 `<img>` 的 `src` / `alt`、下载 `<a>` 的 `href` 分别改为使用 `currentPreview.alt`、`currentPreview.url`。

在 overlay 根节点内加入两个按钮，保持中央图片和右侧下载/关闭工具栏不变：

```tsx
            {gallery.length > 1 && (
              <>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="上一张图片"
                  disabled={!canGoPrevious}
                  className="absolute left-4 top-1/2 -translate-y-1/2 bg-background/10 text-white hover:bg-background/25 hover:text-white"
                  onClick={(event) => {
                    event.stopPropagation()
                    goPrevious()
                  }}
                >
                  <ChevronLeft />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="下一张图片"
                  disabled={!canGoNext}
                  className="absolute right-4 top-1/2 -translate-y-1/2 bg-background/10 text-white hover:bg-background/25 hover:text-white"
                  onClick={(event) => {
                    event.stopPropagation()
                    goNext()
                  }}
                >
                  <ChevronRight />
                </Button>
              </>
            )}
```

不要把这些按钮放入中央图片容器，否则下载/关闭工具栏的定位会受影响。

- [ ] **Step 5: 运行 ImageArea 测试并确认 GREEN**

Run: `pnpm --filter @dreamloom/web exec vitest run test/image-area.test.tsx`

Expected: PASS；多图顺序、键盘、边界、当前下载链接、单图无按钮及既有预览测试全部通过。

---

### Task 2: 人物三类资产接入同一预览列表

**Files:**
- Modify: `apps/web/src/components/EntityCardGrid.tsx:18-19,81-112,452-479`
- Modify: `apps/web/src/views/CharactersView.tsx:105-177`
- Test: `apps/web/test/characters-view.test.tsx:148-201`

**Interfaces:**
- Consumes: Task 1 的 `ImagePreviewItem` 与 `previewImages`。
- Produces: `EntityCardItem.previewImages?: readonly ImagePreviewItem[]`，人物形象与服化道入口共享同一列表。

- [ ] **Step 1: 写入人物三图首尾切换的失败测试**

在“服化道配对”测试切回单人定妆照之后、删除定妆照之前加入：

```tsx
  fireEvent.click(within(card).getByTestId('look-view-threeView-character_001'))
  const threeViewThumb = await within(card).findByRole('img', { name: '林萧三视图' })
  expect(threeViewThumb).toBeInTheDocument()
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  const galleryOverlay = await screen.findByTestId('image-preview-overlay')
  expect(within(galleryOverlay).getByRole('img', { name: '林萧三视图' })).toBeInTheDocument()
  const next = within(galleryOverlay).getByRole('button', { name: '下一张图片' })
  const previous = within(galleryOverlay).getByRole('button', { name: '上一张图片' })
  expect(next).toBeDisabled()

  fireEvent.click(previous)
  expect(within(galleryOverlay).getByRole('img', { name: '林萧定妆照' })).toBeInTheDocument()
  fireEvent.click(previous)
  expect(within(galleryOverlay).getByRole('img', { name: '林萧' })).toBeInTheDocument()
  expect(previous).toBeDisabled()
  expect(within(galleryOverlay).getByRole('link', { name: '下载图片' })).toHaveAttribute(
    'href',
    '/api/assets/asset_test',
  )
  fireEvent.click(within(galleryOverlay).getByRole('button', { name: '关闭预览' }))
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
```

测试运行环境的人物形象图资产为 `asset_test`，定妆照和三视图分别为 `asset_styling`、`asset_three_view`。

- [ ] **Step 2: 运行人物视图测试并确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/characters-view.test.tsx`

Expected: FAIL；人物预览中找不到上一张或下一张按钮。

- [ ] **Step 3: 在 EntityCardItem 和 ImageArea 调用间接线**

在 `EntityCardGrid.tsx` 中把 ImageArea 导入改为：

```ts
import { ImageArea } from './ImageArea.js'
import type { ImagePreviewItem } from './ImageArea.js'
```

在 `EntityCardItem` 的 `imageUrl?: string` 后增加：

```ts
  previewImages?: readonly ImagePreviewItem[]
```

在人物形象与服化道两个 `ImageArea` 上分别加入条件展开：

```tsx
                  {...(item.previewImages !== undefined
                    ? { previewImages: item.previewImages }
                    : {})}
```

- [ ] **Step 4: 按固定顺序构造人物预览列表**

在 `CharactersView` 的 `characters.map((character) => {` 内、`return` 前加入：

```ts
        const previewImages = [
          ...(character.avatarAssetId !== undefined
            ? [{ url: assetStore.url(character.avatarAssetId), alt: character.name }]
            : []),
          ...(character.stylingAssetId !== undefined
            ? [{ url: assetStore.url(character.stylingAssetId), alt: `${character.name}定妆照` }]
            : []),
          ...(character.stylingThreeViewAssetId !== undefined
            ? [{ url: assetStore.url(character.stylingThreeViewAssetId), alt: `${character.name}三视图` }]
            : []),
        ]
```

在返回的 `EntityCardItem` 对象中增加 `previewImages,`。列表只包含已存在资产，顺序不能按卡片当前 tab 改变。

- [ ] **Step 5: 运行两组相关测试并确认 GREEN**

Run: `pnpm --filter @dreamloom/web exec vitest run test/characters-view.test.tsx test/image-area.test.tsx`

Expected: PASS；人物三图可切换且首尾停止，缺失资产和既有单图行为不回归。

---

### Task 3: 真实交互与全量验证

**Files:**
- 无新增代码；复核上述文件。

**Interfaces:**
- Consumes: Task 1、Task 2 的多图预览实现。
- Produces: 实际浏览器切换证据与全仓验证结果。

- [ ] **Step 1: 在真实人物卡上验证**

使用包含形象图、定妆照、三视图的人物（例如本地泰坦尼克工作区的杰克·道森）：

1. 从三视图打开预览，确认下一张禁用。
2. 连续点击上一张，确认依次变为定妆照、形象图，随后上一张禁用。
3. 确认下载 href 对应当前图片，关闭预览正常。

- [ ] **Step 2: 运行全仓验证**

依次运行：

```bash
pnpm test
pnpm lint
pnpm build
```

Expected: 三条命令均退出码 0。若有失败，先区分本次回归与工作区既有问题，本次导致的失败必须修复后重跑。
