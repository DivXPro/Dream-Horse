# 梦马 DreamHorse

**从故事创意到剧本、分镜与视觉制片的一体化创作工作台。**

[English](README.md)

梦马把写作和制作放进同一个项目：从构思故事、整理角色与场景，到规划镜头、
准备影像制作，都可以围绕同一份创作资料展开。你可以亲自创作，也可以让理解
项目上下文的 AI 助手参与。

![《苏丹的游戏》项目的制片画布，展示分镜、参考素材与时间线](docs/screenshots/showcase-production-zh.png)

*以下特性展示图使用《苏丹的游戏》项目的实际界面截图。*

## 从故事到制作

### 编写和发展故事

从故事大纲开始，也可以直接编写剧本。按集和场次导航，同时管理角色、布景、
道具与世界观。剧本编辑器在同一份结构化文档上支持好莱坞与亚洲剧本展示格式。

![《苏丹的游戏》项目中的角色资料与形象](docs/screenshots/showcase-characters-zh.png)

### 规划镜头

将场次发展为分镜，在看板或画布中组织镜头、描述和画面。配置 AI 服务后，
也可以使用自动分镜辅助生成初稿。

![《苏丹的游戏》项目中包含镜头画面和描述的分镜画布](docs/screenshots/showcase-storyboard-zh.png)

### 将参考素材带入制片

在制片画布中汇集分镜与项目参考素材，组织成制片卷，并准备视频生成。
图像和视频生成能力取决于配置的服务商及模型。

### 在虚拟摄影棚中调度

在 3D 场景中布置物体和角色，调整变换，使用摄影机与时间线探索镜头。
Agent 也能操作当前场景；使用支持视觉的模型时，还能查看摄影机预览。

### 与 AI 助手共同创作

让 Agent 帮助发展故事、处理项目素材或执行支持的编辑操作。任务列表展示执行
进度；任务运行时仍可发送新指示，引导下一次模型请求中的后续工作。

### 探索互动故事

在互动工坊中使用故事节点、选项、变量和互动组件，创作并预览分支体验。
更多细节见[互动工坊设计文档](docs/interaction-workshop-design.md)。

## 开始使用

### 桌面版

梦马提供适用于 macOS 和 Windows 的 Electron 桌面应用，通过本地服务运行，
数据库与素材保存在应用用户数据目录中。可在
[DreamHorse 发布页面](https://github.com/DivXPro/Dream-Horse/releases)查看可用安装包。
[桌面打包指南](docs/desktop-packaging.md)介绍安装包的构建和分发；
[发布检查单](docs/desktop-release-checklist.md)包含备份与平台相关信息。

### 从源码运行

准备 Node.js 22、pnpm 10 以及当前平台所需的原生模块构建环境。桌面版发布
流程使用 Node.js 22。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

打开 [http://localhost:5173](http://localhost:5173)。开发环境中的 Web 服务会将
API 请求代理到本地应用服务的 `8787` 端口。

创建项目后即可开始写作。使用 Agent 或生成图像、视频时，请在应用中配置相应
的服务商和凭证；可用功能、模型和费用由所选服务决定。服务端也支持通过
`OPENAI_API_KEY`、`ANTHROPIC_API_KEY` 等环境变量配置支持的 Agent 服务。

## 开发

项目使用 pnpm workspace，主要目录包括：

| 路径 | 用途 |
| --- | --- |
| `apps/web` | React 应用 |
| `apps/server` | 应用 API、存储和内嵌 Agent 宿主 |
| `apps/desktop` | Electron 桌面外壳 |
| `apps/agent-service` | 可选的独立 Agent 服务 |
| `packages/agent-runtime` | Agent 运行时和工具 |
| `packages/script-core` | 结构化故事文档与领域命令 |
| `packages/script-react` | 剧本编辑器组件 |
| `packages/wrangler` | 互动故事运行时及相关包 |

```bash
pnpm test          # 运行工作区测试
pnpm build         # 构建工作区的包和应用
pnpm lint          # 运行工作区检查
pnpm playground    # 启动剧本编辑器 Playground
pnpm test:e2e      # 运行 Playground 端到端测试
```

桌面应用使用 SQLite 和本地素材存储；浏览器编辑器使用 Loro 和 IndexedDB，
项目及媒体 API 由服务端提供。外部 AI 服务等部分功能需要联网。

Agent 默认没有固定的步骤上限。可通过 `AGENT_STEP_BUDGET_CHAT`、
`AGENT_STEP_BUDGET_STORYBOARD` 和 `AGENT_STEP_BUDGET_CAMERA_STUDIO` 分别
设置上限；未设置或设为 `0` 表示不限制。达到上限后，会话中会提供继续操作。

部分视频服务需要公网可访问的参考素材地址。可以在视频设置中启用通过
Higgsfield 发布参考素材，或设置 `VIDEO_GEN_HIGGSFIELD_UPLOADS=1`；当服务商
报告链接过期时，可以重新发布。

## 更多文档

- [桌面打包](docs/desktop-packaging.md)和[发布检查单](docs/desktop-release-checklist.md)
- [摄影棚资产包](docs/stage-asset-packs.md)和 [Theatre 集成](vendor/dreamerbird/README.md)
- [单机与 SaaS 架构](docs/standalone-saas-compatibility.md)
- [互动插件发布](docs/wrangler-plugin-publication.md)
- [术语表](docs/glossary.md)

共用的 HookSidebar 改编自 [Rare UI 的 Hook Sidebar](https://www.rareui.com/components/hooksidebar)，并按其许可证要求保留署名。
