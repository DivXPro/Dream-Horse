# i18n 约定

- key 按 `域.子域.条目` 命名(Phase 3 起逐批扩),域清单:`common`(通用动作/状态)、`shell`(App 外壳/导航/全局错误)、`account`(本地账号哨兵文案)、`settings`、`agent`、`script`、`entity`、`production`、`stage`、`storyboard`、`media`、`dialogs`、`theme`。
- `locales/zh-CN.ts` 是唯一类型源。每个语言包都以 `typeof zhCN` 声明，新增 key 时同步更新全部语言包。
- 语言探测顺序为 `localStorage`(`dreamloom-language`)、`navigator`，默认回落 `zh-CN`。支持 `zh-CN` / `en` / `ja` / `ru` / `fr` / `es` / `pt` / `ko`。葡语采用巴西葡语，`pt-BR` 和 `pt-PT` 均使用 `pt` 语言包。
- 语言切换入口是左下角账户菜单的「语言」。每个语言选项用该语言
  自己的文字显示(`i18n/index.ts` 的 `LANGUAGE_LABELS`),不随当前界面语言变,并在名称前
  带对应国旗(`LANGUAGE_FLAGS`)。国旗来自 [flag-icons v7.5.0](https://github.com/lipis/flag-icons/tree/v7.5.0)，
  随应用打包在 `apps/web/public/language-flags/`，该目录包含 MIT 许可。
- 新增语言时要同时补:语言包 `locales/<lang>.ts`(`typeof zhCN` 卡结构)、
  `SUPPORTED_LOCALES`、`LANGUAGE_LABELS`/`LANGUAGE_FLAGS` 和对应的国旗资源、`script-react` 的编辑器
  字典与枚举域文案、以及 `locales/all-locales.test.ts`(结构/插值/数组长度/漏翻走查)。
- Agent 通过 `Accept-Language` 识别界面语言，按该语言交流并生成会话标题。新建剧目时以界面语言预选语言，保存后的语言用于创作产物、默认集名和场标题选项。旧剧目的创作语言仍可通过剧本文本识别。模型使用的指南和工具描述可回落到英文，技能文档沿用原文。
- 组件侧统一从 `@/i18n` 取 `useTranslation` / `Trans`,不要直接依赖 `react-i18next` 的全局默认实例。
