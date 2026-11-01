# 人物三视图确认交互与缩略图展示设计

## 目标

三视图生成或重抽的二次确认窗口在任务提交后立即关闭，不等待生图完成。人物卡中的三视图缩略图高度撑满方形媒体区，宽度按图片原比例扩展并居中裁切；全屏预览仍完整显示图片。

## 现状与问题

`apps/web/src/components/EntityCardGrid.tsx` 的三视图确认按钮只调用 `threeViewGen.onGenerate()`，没有同步关闭 `threeViewConfirm`，导致确认窗口在任务提交后仍然保留。

缩略图由 `apps/web/src/components/ImageArea.tsx` 统一渲染，当前所有图片共用 `h-full w-full object-cover`。三视图需要独立的尺寸约束，明确以高度为基准，而不是继续与单人定妆照共用宽度约束。

## 确认窗口交互

保留生成和重抽前的二次确认：

- 点击“生成”或“确认重抽”后，同步将 `threeViewConfirm` 设为 `false`，随后调用现有 `threeViewGen.onGenerate()`。
- 确认窗口不承载生图任务的 pending 状态，不等待请求成功、失败或图片回填。
- 取消按钮不发起任务，现有生成提示词、参考图、尺寸、图片绑定、失败处理和卡片 busy 状态保持不变。
- 不修改通用 `AlertDialogAction`，避免影响其他确认流程。

## 三视图缩略图

为 `ImageArea` 增加可选的缩略图 class 定制入口，只替换卡片内 `<img>` 的默认 class，不影响全屏预览 `<img>`：

- 默认仍为 `h-full w-full object-cover`，现有分镜、人物形象和单人定妆照不变。
- 三视图传入 `h-full w-auto max-w-none object-cover`。
- 三视图高度等于方形容器高度，宽度按原始宽高比自动计算；现有 `flex items-center justify-center` 负责水平居中，外层 `overflow-hidden` 裁掉左右超出部分。
- 全屏预览继续使用 `object-contain`，完整展示三视图，不采用卡片裁切规则。

## 验证

采用测试先行：

1. 使用受控未完成的生图请求，点击确认后断言请求已发起且 `alertdialog` 已消失；随后结束请求，避免悬挂异步任务。
2. 断言三视图缩略图包含 `h-full`、`w-auto`、`max-w-none` 和 `object-cover`，单人定妆照仍使用默认 `w-full`。
3. 打开三视图全屏预览，断言预览图片仍使用 `object-contain`，且不继承三视图缩略图的宽度规则。
4. 运行相关 Vitest、全量 `pnpm test`、`pnpm lint` 与 `pnpm build`。既有无关失败单独报告，不通过扩大本次修改范围来处理。
