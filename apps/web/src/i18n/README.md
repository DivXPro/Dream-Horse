# i18n 约定

- key 按 `域.子域.条目` 命名(Phase 3 起逐批扩),域清单:`common`(通用动作/状态)、`shell`(App 外壳/导航/全局错误)、`account`(本地账号哨兵文案)、`settings`、`agent`、`script`、`entity`、`production`、`stage`、`storyboard`、`media`、`dialogs`、`theme`。
- `locales/zh-CN.ts` 是唯一类型源;`locales/en.ts` 必须声明 `export const en: typeof zhCN`,
  保证两种语言 key 编译期完全对齐。
- 新 key 必须中英在同一 PR 补齐。
- 语言探测顺序:`localStorage`(`dreamloom-language`)→ `navigator`;回落 `zh-CN`。
- 组件侧统一从 `@/i18n` 取 `useTranslation` / `Trans`,不要直接依赖 `react-i18next` 的全局默认实例。
