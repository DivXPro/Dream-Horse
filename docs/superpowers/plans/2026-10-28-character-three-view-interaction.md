# 人物三视图确认交互与缩略图展示 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 三视图确认窗口在任务提交后立即关闭，缩略图高度撑满并横向裁切，全屏预览仍完整显示。

**Architecture:** 只在 `EntityCardGrid` 的三视图确认回调中同步关闭本地弹窗状态。`ImageArea` 增加仅控制卡片缩略图的可选 class，默认样式与全屏预览保持不变，三视图由调用方传入高度优先的宽图规则。

**Tech Stack:** React、TypeScript、Tailwind CSS v4、Base UI、Testing Library、Vitest、pnpm workspace。

## Global Constraints

- 设计依据：`docs/superpowers/specs/2026-10-28-character-three-view-interaction-design.md`。
- 保留二次确认，不修改通用 `AlertDialogAction`，不让弹窗等待生图完成。
- 三视图缩略图使用 `h-full w-auto max-w-none object-cover`；默认仍为 `h-full w-full object-cover`。
- 全屏预览继续 `object-contain`，不继承缩略图 class。
- 保留当前工作区已有修改，只编辑本计划列出的文件；不自动执行 `git commit`。

---

### Task 1: 确认后立即关闭三视图确认窗口

**Files:**
- Modify: `apps/web/src/components/EntityCardGrid.tsx:711-733`
- Test: `apps/web/test/characters-view.test.tsx:29-56,103-146`

**Interfaces:**
- Consumes: 现有 `threeViewConfirm: boolean`、`setThreeViewConfirm`、`item.look.threeViewGen.onGenerate(): void`。
- Produces: 点击生成或确认重抽时先同步关闭弹窗，再启动现有生图链，请求未完成也不保留 `alertdialog`。

- [ ] **Step 1: 让测试生图请求可受控挂起**

将 `makeImageGenFetch` 的签名和 POST 分支调整为：

```ts
function makeImageGenFetch(posted: Record<string, unknown>[], jobGate?: Promise<void>) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/image-gen/providers')) {
      return jsonResponse({ providers: [], defaultProvider: null })
    }
    if (url.includes('/image-gen/jobs') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      posted.push(body)
      await jobGate
      return jsonResponse({
        job: {
          id: 'job_1',
          workspaceId: 'workspace_dreamloom',
          provider: 'mock',
          model: null,
          status: 'running',
          request: body,
          assetIds: null,
          error: null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      })
    }
    if (url.includes('/image-gen/jobs')) return jsonResponse({ jobs: [] })
    return jsonResponse({}, 404)
  }) as unknown as typeof fetch
}
```

`await undefined` 会立即继续，因此其他既有调用不需要增加参数。

- [ ] **Step 2: 写入弹窗应在请求完成前关闭的失败断言**

在三视图生成测试开头改为：

```ts
  const posted: Record<string, unknown>[] = []
  let releaseJob!: () => void
  const jobGate = new Promise<void>((resolve) => { releaseJob = resolve })
  const { runtime } = renderCharactersWithImageGen(makeImageGenFetch(posted, jobGate))
```

保留取消确认不发请求的现有步骤。确认生成并等待 `posted` 长度为 1 后，加入：

```ts
  try {
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  } finally {
    releaseJob()
  }
```

`finally` 确保即使 RED 断言失败，挂起的 fetch 也会释放。其余提示词、参考图和尺寸断言保持不变。

- [ ] **Step 3: 运行人物视图测试并确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/characters-view.test.tsx`

Expected: FAIL；生图请求已经发出，但 `alertdialog` 仍存在，证明测试捕获了当前确认窗口未关闭的问题。

- [ ] **Step 4: 同步关闭弹窗后再调用生成**

将确认按钮回调改为：

```tsx
              onClick={() => {
                setThreeViewConfirm(false)
                item.look?.threeViewGen?.onGenerate()
              }}
```

不添加 `await`，不把请求状态写回弹窗，不修改通用按钮组件。

- [ ] **Step 5: 运行人物视图测试并确认 GREEN**

Run: `pnpm --filter @dreamloom/web exec vitest run test/characters-view.test.tsx`

Expected: PASS；弹窗在挂起请求期间已关闭，既有生成、重抽和取消行为不回归。

---

### Task 2: 三视图缩略图采用高度优先的横向裁切

**Files:**
- Modify: `apps/web/src/components/ImageArea.tsx:6-39,137-152`
- Modify: `apps/web/src/components/EntityCardGrid.tsx:445-458`
- Test: `apps/web/test/characters-view.test.tsx:148-179`

**Interfaces:**
- Consumes: Task 1 的三视图弹窗行为不变；现有 `viewingThreeView` 布尔值。
- Produces: `ImageAreaProps.thumbnailClassName?: string`，默认 `h-full w-full object-cover`；三视图调用方传入 `h-full w-auto max-w-none object-cover`。

- [ ] **Step 1: 写入三视图与全屏预览的失败样式测试**

在“服化道配对”测试中，把取得三视图图片的步骤保存为变量并断言：

```ts
  const threeViewImage = await within(card).findByRole('img', { name: '林萧三视图' })
  expect(threeViewImage).toHaveAttribute('src', '/api/assets/asset_three_view')
  expect(threeViewImage).toHaveClass('h-full', 'w-auto', 'max-w-none', 'object-cover')
  expect(threeViewImage).not.toHaveClass('w-full')
```

随后打开卡片内的预览并验证全屏图片不受缩略图规则影响：

```ts
  fireEvent.click(within(card).getByRole('button', { name: '预览图片' }))
  const preview = await screen.findByTestId('image-preview-overlay')
  const previewImage = within(preview).getByRole('img', { name: '林萧三视图' })
  expect(previewImage).toHaveClass('object-contain')
  expect(previewImage).not.toHaveClass('w-auto', 'max-w-none')
  fireEvent.click(within(preview).getByRole('button', { name: '关闭预览' }))
  await waitFor(() => expect(screen.queryByTestId('image-preview-overlay')).toBeNull())
```

切回单人定妆照后保留 src 断言，并增加：

```ts
  expect(within(card).getByRole('img', { name: '林萧定妆照' })).toHaveClass('h-full', 'w-full', 'object-cover')
```

- [ ] **Step 2: 运行人物视图测试并确认 RED**

Run: `pnpm --filter @dreamloom/web exec vitest run test/characters-view.test.tsx`

Expected: FAIL；三视图缩略图当前有 `w-full`，没有 `w-auto` 和 `max-w-none`。全屏预览断言应独立通过。

- [ ] **Step 3: 为 ImageArea 增加只影响缩略图的可选 class**

在 `ImageAreaProps` 中增加：

```ts
  /** Optional class for the card thumbnail; the lightbox keeps its own fit. */
  thumbnailClassName?: string
```

在解构中增加默认值：

```ts
  thumbnailClassName = 'h-full w-full object-cover',
```

将卡片内图片改为：

```tsx
        <img ref={imageRef} src={imageUrl} alt={alt} className={thumbnailClassName} />
```

不修改全屏预览图片的 `max-h-* max-w-* object-contain` class。

- [ ] **Step 4: 仅在三视图视图传入高度优先规则**

在 `EntityCardGrid` 的三视图/定妆照共用 `ImageArea` 上增加条件展开：

```tsx
                  {...(viewingThreeView
                    ? { thumbnailClassName: 'h-full w-auto max-w-none object-cover' }
                    : {})}
```

使用条件展开而不是显式传 `undefined`，符合仓库 `exactOptionalPropertyTypes` 约束。保留现有 `className="absolute inset-0"` 和外层方形容器。

- [ ] **Step 5: 运行相关测试并确认 GREEN**

Run: `pnpm --filter @dreamloom/web exec vitest run test/characters-view.test.tsx test/image-area.test.tsx`

Expected: PASS；三视图使用新规则，单人定妆照和 `ImageArea` 默认值、FLIP 预览、下载与关闭行为均不回归。

---

### Task 3: 全量验证

**Files:**
- 无新增代码；核对 Task 1、Task 2 所列文件及设计文档。

**Interfaces:**
- Consumes: 已通过的 `characters-view` 与 `image-area` 测试。
- Produces: 可复核的全仓测试、类型检查和构建结果。

- [ ] **Step 1: 运行全仓测试**

Run: `pnpm test`

Expected: 退出码 0；若出现失败，先与修改前基线和本任务相关测试对比，本次回归必须修复。

- [ ] **Step 2: 运行全仓 lint**

Run: `pnpm lint`

Expected: 退出码 0。已知工作区可能存在与本次无关的 `apps/web/vitest.config.ts:17` 类型错误；若仍只有该项，准确报告为既有阻塞，不修改无关配置来扩大范围。

- [ ] **Step 3: 运行全仓构建**

Run: `pnpm build`

Expected: 退出码 0。构建警告与错误分开记录，不把警告描述成失败，也不把未通过的检查描述成成功。
