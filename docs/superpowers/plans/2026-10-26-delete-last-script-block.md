# 删除最后一个剧本块 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 删除至空文档时受控保留一个带新 `blockId` 的空 `action`，避免无 id 场头导致导出异常和页面白屏。

**Architecture:** 保留 `block+` schema 和严格快照校验，在现有 `ScriptTabCycleExtension` 的 ProseMirror 插件中通过 `appendTransaction` 替换删空后自动产生的非法默认场头。统一事务边界覆盖结构化块删除、普通退格及全选删除。

**Tech Stack:** TypeScript、Tiptap、ProseMirror、Loro、Vitest。

## Global Constraints

- 新 `action` 必须带非空 `blockId`，不得复用被删除场头的 id。
- 合法 `sceneHeading` 不得被转换；场景数允许为 0。
- 不放宽 `WorkspaceSession.exportSnapshot()` 的稳定 id 校验，不新增依赖。
- 不自动执行 git commit。

---

### Task 1: 空文档 action 兜底

**Files:**
- Modify: `packages/script-react/src/extensions/script-tab-cycle.ts:94-143`
- Test: `packages/script-react/src/test/tab-cycle.test.ts`

**Interfaces:**
- Consumes: 现有 `createId('block')`、`TextSelection`、ProseMirror `Plugin.appendTransaction`、`createEpisode(session, { title }): EpisodeId`。
- Produces: 删除导致 `block+` 自动补入无稳定 id 的唯一场头时，同一 dispatch 周期改成一个空 `action`；其他文档状态不变。

- [x] **Step 1: Write the failing test**

在测试导入中加入 `createEpisode`，并在 `Backspace 删除结构化块整块` describe 中添加：

```ts
it('deleting the final block leaves one empty action with a fresh blockId', async () => {
  const session = createWorkspaceSession()
  const episodeId = createEpisode(session, { title: '空剧本' })
  const editor = createScriptEditor({
    session,
    episodeId,
    format: 'hollywood',
    element: document.createElement('div'),
  })
  await nextTick()

  const headingId = editor.state.doc.child(0).attrs.blockId as string
  const actionId = editor.state.doc.child(1).attrs.blockId as string
  editor.commands.selectAll()
  editor.commands.deleteSelection()
  await nextTick()

  expect(editor.state.doc.childCount).toBe(1)
  const fallback = editor.state.doc.firstChild!
  expect(fallback.type.name).toBe('action')
  expect(fallback.textContent).toBe('')
  expect(fallback.attrs.blockId).toMatch(/^block_[a-z0-9]{12}$/)
  expect(fallback.attrs.blockId).not.toBe(actionId)
  expect(session.exportSnapshot().episodes[episodeId]?.blocks).toEqual([
    { type: 'action', blockId: fallback.attrs.blockId, text: '' },
  ])

  editor.commands.undo()
  await nextTick()
  expect(editor.state.doc.childCount).toBe(2)
  expect(editor.state.doc.child(0).type.name).toBe('sceneHeading')
  expect(editor.state.doc.child(0).attrs.blockId).toBe(headingId)
  expect(editor.state.doc.child(1).type.name).toBe('action')
  expect(editor.state.doc.child(1).attrs.blockId).toBe(actionId)
  editor.destroy()
})
```

- [x] **Step 2: Run test to verify it fails**

Run: `npx vitest run --project script-react packages/script-react/src/test/tab-cycle.test.ts`

Expected: 新测试 FAIL；删除后唯一节点为 `sceneHeading`，其 `blockId/sceneId` 为 `null`，快照导出抛 `sceneHeading 缺少稳定 id`。

- [x] **Step 3: Write minimal implementation**

在 `addProseMirrorPlugins()` 返回数组中加入：

```ts
new Plugin({
  key: new PluginKey('emptyScriptFallback'),
  appendTransaction: (transactions, _oldState, newState) => {
    if (!transactions.some((tr) => tr.docChanged)) return null
    if (newState.doc.childCount !== 1) return null
    const only = newState.doc.firstChild
    if (
      only?.type.name !== 'sceneHeading' ||
      (only.attrs.blockId && only.attrs.sceneId)
    ) {
      return null
    }
    const actionType = newState.schema.nodes.action
    if (!actionType) return null
    const action = actionType.create({ blockId: createId('block') })
    const tr = newState.tr.replaceWith(0, newState.doc.content.size, action)
    tr.setSelection(TextSelection.create(tr.doc, 1))
    return tr
  },
}),
```

- [x] **Step 4: Run focused tests and type check**

Run: `npx vitest run --project script-react packages/script-react/src/test/tab-cycle.test.ts`

Expected: 全部 PASS，包括一次撤销恢复删除前的完整内容。

Run: `pnpm --filter @dreamloom/script-react lint`

Expected: TypeScript 无错误。

- [x] **Step 5: Run package regression tests**

Run: `pnpm --filter @dreamloom/script-react test`

Expected: script-react 全部测试 PASS。

- [x] **Step 6: Verify the original browser scenario**

在空剧本中先删除空场头，再删除剩余空 action；全选删除也验证一次。

Expected: 编辑器最终只剩一个空 action，右侧场景数为 0、字数为 0，页面不白屏；撤销可恢复删除前内容。
