# DreamLoom Agent Guide

## 技术栈约定

- 包管理器:pnpm@10(pnpm-workspace 单仓,`apps/web` + `packages/*`)
- 测试:vitest(运行 `npx vitest run <file>`)

## UI 组件:shadcn + Base UI

- **组件库采用 shadcn/ui 的 `base-nova` 风格,底层原语是 `@base-ui/react`(不是 Radix)。**
  `apps/web/components.json` 已声明 `"style": "base-nova"`,现有 `button/popover/dialog/...` 均基于此。
- 新组件优先用 CLI 从 registry 引入:`npx shadcn@latest add <component>`,落在
  `apps/web/src/components/ui/`,再按需调整。
- 组合式 API:`Tooltip`/`Popover`/`Dialog` 等以 `Xxx` + `XxxTrigger` + `XxxContent` 导出;
  触发器包裹 Button 等自定义组件时用 Base UI 的 `render` prop,如
  `<TooltipTrigger render={<Button ... />}>`,不要多包一层 DOM。
- 样式:Tailwind v4(CSS-first,无 tailwind.config)+ `tw-animate-css` 动画工具类 + `cn()`(`@/lib/utils`)。
  Base UI 状态用 `data-open` / `data-closed` / `data-[side=...]` 属性选择器挂动画。
- 动效数值对齐 motion-token 规范(transitions-polish skill):tooltip 150ms 淡入 + 0.98 微缩放、
  icon swap 250ms ease-in-out 对称、open/close 不对称(open 慢 close 快)等;hover 意图延迟用组件的
  `delay` prop(Base UI 里 `delay` 属于 Provider 层)。
