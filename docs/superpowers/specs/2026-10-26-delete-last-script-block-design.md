# 删除最后一个剧本块后补空 action

## 目标

删除导致剧本编辑器文档为空时，由删除命令受控补入一个带新 `blockId` 的空 `action`。允许剧集场景数为 0，不再由 ProseMirror 为满足 `block+` 自动补入缺少稳定 id 的 `sceneHeading`。

## 方案

在 `packages/script-react/src/extensions/script-tab-cycle.ts` 的 ProseMirror 插件中增加统一事务兜底。`block+` 在删空文档后会立即自动补一个默认 `sceneHeading`，因此不能只在结构化块删除命令里检查空文档；普通 action 的 Backspace/Delete 和全选删除也必须覆盖。

`appendTransaction` 检查事务后的文档：若只剩一个缺 `blockId/sceneId` 的 `sceneHeading`，即识别为非法自动补块，则在同一 dispatch 周期用空 `action` 替换它。新 action 使用 `createId('block')` 生成新 `blockId`，光标放入该块。合法场头不受影响。

该处理不修改 `ScriptDocument` 的 `block+` 约束，不放宽 `WorkspaceSession.exportSnapshot()` 的稳定 id 校验，也不改变删除后仍有正常内容的行为。撤销继续走现有 Loro 机制，并由回归测试验证。

## 数据流与异常处理

- 删除后仍有块：保持现有行为，不新增节点。
- 删除后文档为空：补入唯一空 `action`，场景数为 0，字数统计和快照导出正常。
- 新 `action` 必须带非空 `blockId`；不得引入 `sceneId`，也不得复用被删除场头的 id。
- 不增加错误吞没或导出兜底；稳定 id 不变量仍在写入侧保证。

## 验证

在 `packages/script-react/src/test/tab-cycle.test.ts` 增加回归测试：

1. 创建只有空场头和空 action 的新剧集，删除场头后再删除最后的 action。
2. 断言文档只剩一个空 action，具有非空 `blockId`，没有 `sceneHeading`。
3. 断言 `exportWorkspaceSnapshot(session)` 不抛错，导出块与上述状态一致。
4. 断言一次撤销恢复删除前的最后一块。
5. 运行 script-react 相关测试及类型检查，并在浏览器验证删除至空文档不再白屏。
