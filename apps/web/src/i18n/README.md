# i18n 约定

- key 按 `域.子域.条目` 命名(Phase 3 起逐批扩),域清单:`common`(通用动作/状态)、`shell`(App 外壳/导航/全局错误)、`account`(本地账号哨兵文案)、`settings`、`agent`、`script`、`entity`、`production`、`stage`、`storyboard`、`media`、`dialogs`、`theme`。
- `locales/zh-CN.ts` 是唯一类型源;`locales/en.ts` 必须声明 `export const en: typeof zhCN`,
  保证两种语言 key 编译期完全对齐。
- 新 key 必须中英在同一 PR 补齐。
- 语言探测顺序:`localStorage`(`dreamloom-language`)→ `navigator`;回落 `zh-CN`。支持 `zh-CN` / `en` / `ja` / `ru`。
- 语言切换入口是左下角账户菜单(外观 → 语言),**不在**设置页;每个语言选项用该语言
  自己的文字显示(`i18n/index.ts` 的 `LANGUAGE_LABELS`),不随当前界面语言变,并在名称前
  带对应国旗(`LANGUAGE_FLAGS`)。
- 新增语言时要同时补:语言包 `locales/<lang>.ts`(`typeof zhCN` 卡结构)、
  `SUPPORTED_LOCALES`、`LANGUAGE_LABELS`/`LANGUAGE_FLAGS`、`script-react` 的编辑器
  字典与枚举域文案、以及 `locales/all-locales.test.ts`(结构/插值/数组长度/漏翻走查)。
- Agent 侧:`ja`/`ru` 的 persona(以及交流语言指令)已翻译,指南与工具描述走英文
  回退(`apps/server/src/i18n/localized.ts` 的 `pick`),技能文档仍为中文。
- 组件侧统一从 `@/i18n` 取 `useTranslation` / `Trans`,不要直接依赖 `react-i18next` 的全局默认实例。
