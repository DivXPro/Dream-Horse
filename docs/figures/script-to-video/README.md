# DreamHorse：电影制片装配机

独立、可交互的 Anatomy 图解。打开 `index.html` 查看深色版，或打开 `script-to-video-light.html` 查看浅色版；页面内也可直接切换主题。HTML 已内联全部运行代码，无需安装依赖或启动应用。

## 机器如何解释项目

- **剧本进给**：托纸盘、进纸辊和移动剧本页对应结构化剧本文档。
- **角色独立生成**：选角转台依次造出两男两女，各有不同的体态、发型、服装轮廓和姿势；对应角色形象、定妆照与三视图生成链路。
- **布景独立生成**：龙门打印头搭出房屋、门窗、树木和路灯；对应布景堪景图与多视图生成。
- **道具独立生成**：工作台分别造出提灯、书本和雨伞；对应道具设定图任务。
- **镜头装配**：台车把三路素材汇入同一镜头托盘，场记板、剪辑转轮和分镜卡表示按场景、胶片与镜头顺序组织时间轴。
- **摄影与成片**：带遮光斗、多层镜筒、跟焦轮和监视器的摄影机拍摄顺序关键帧；异步任务完成后，放映机片盘收卷，试片屏播放成片。尾帧可继续用于下一卷接力生成。

整台机器由 290 个有记录的实体零件组成。演示数据为一卷 4 个镜头，时长 3 + 3 + 4 + 2 = 12 秒；它是解释性示例，不表示真实生成耗时或产品上限，也不表示项目只有一个全自动按钮。

## 交互

- 自动逐站演示；点击工序卡可重放该工序。
- 聚焦机器后，`←` / `→` 切换工序，`Home` / `End` 到首尾，`Space` 重放，`Escape` 恢复自动演示。
- 点击角色、布景或道具可重放独立生成；点击台车进入装配，点击摄影机进入拍摄。
- 支持暂停/继续、当前步重放、双主题切换、窄屏布局与 `prefers-reduced-motion`。
- 动画离屏停止；减少动态效果时直接展示当前工序的代表性完成态。

## 重新生成

```sh
node build.mjs          # 深色版，并进行几何审查所需的几何记录与排序
node build.mjs --light  # 浅色版
node build.mjs --audit  # 完整几何审查，应输出 audit passed
node build.mjs --parts  # 打印设计零件谱系
```

`model.mjs` 是唯一流程与读数模型，包含概念、零件谱系、工序时长、4 镜示例及 `frameAt()`；页面动画和文字读数都由它驱动。`build.mjs` 生成静态零件、深度顺序和交互代码，每次运行重写当前主题的一个独立 HTML：默认深色，`--light` 为浅色。每次构建（包括 `--audit`）都会重写对应 HTML，因此审查前请先提交或备份需要保留的版本。

几何审查覆盖支撑、实体相交、真实深度顺序、曲面轮廓和记录形状覆盖。线端检查使用 Anatomy 自带工具：

```sh
node /path/to/anatomy/scripts/lines.mjs index.html
node /path/to/anatomy/scripts/lines.mjs script-to-video-light.html --reduced
```

## 流程依据

- 剧本文档与稳定实体引用：`packages/script-core/src/schema.ts`、`packages/agent-runtime/src/agent/tools/script.ts`。
- 角色形象/定妆照/三视图：`apps/web/src/views/CharactersView.tsx`。
- 布景堪景图与多视图：`apps/web/src/views/SetsView.tsx`。
- 道具设定图：`apps/web/src/views/PropsView.tsx`；三类生成结果分别通过 binding 回填实体档案：`apps/server/src/imagegen/binding.ts`。
- 分镜与镜头定稿：`apps/web/src/views/StoryboardView.tsx`、`apps/web/src/views/ProductionView.tsx`。
- 胶片按场景、顺序与镜头时间轴组织：`apps/web/src/videogen/brief.ts`；单卷预算常量见 `packages/script-core/src/schema.ts` 的 `ROLL_MAX_SEC`。
- 提示词合成：`apps/server/src/videogen/compose.ts`；异步 provider 任务、参考素材、状态轮询、成片保存与尾帧接力：`apps/server/src/videogen/service.ts`、`apps/server/src/videogen/frames.ts`。

图形使用 Anatomy 的 `iso-kit.mjs`、`lathe.mjs`、`tube.mjs` 与 `audit.mjs`（MIT）；授权文本见本目录 `LICENSE`。
