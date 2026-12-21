# Wrangler 播放器与交互插件 SDK 实施计划

> **执行方式**：使用 `subagent-driven-development` 或 `executing-plans` 按任务推进。每项先跑目标用例，再完成实现并复跑。提交由用户另行授权。

**目标**：消费端传入影片清单和媒体地址即可嵌入播放。DreamHorse 制作端复用同一播放器试播。现有 Canvas 来电卡独立构建和托管，两端根据同一影片引用动态加载它。

**架构**：`@dreamloom/wrangler` 维护剧情规则和浏览器媒体绑定。`@dreamloom/wrangler-player` 组合影片运行时、视频舞台、默认控制和插件生命周期。`@dreamloom/wrangler-plugin-sdk` 给插件作者提供类型和绘制工具。来电插件产物由插件目录解析为浏览器 ES Module。

**技术栈**：pnpm 10、TypeScript、Zod、tsup、Vite、Vitest、Playwright Chromium、FFmpeg `libvpx`、可选 GSAP 3.15.1。

## 范围与仓库基线

- 编写此计划时，`main` 已包含 `d8ccd77b` 的动作与渲染器实现，原交互剧本 worktree 已不在 `git worktree list`。执行时以包含该提交及后续互动改动的当前分支为基线，先核对 `git status --short` 并保留并发修改。计划文件位于可纳入版本控制的 `docs/`，便于交给其他 worktree。
- 画面内渲染用普通 DOM 或 Canvas，和视频共享显示区域、裁切与全屏容器。默认开始、播放、暂停和重试控件位于画面外，视频关闭原生 controls。默认屏幕内支持片中选择、片中动作、片尾选择和结局。
- 延续现有一次访问内动作最多成功一次、选择在片尾提交、无人选择走默认路线、变量跨分支汇合、从任意节点以初值试播的语义。节点最多引用一个呈现插件，现有选择窗口与单个片中动作继续各自按其数据运作。
- 首版执行可信插件目录里的模块，以及宿主显式注册的本地渲染器。插件和宿主页共享 JavaScript 执行环境。影片里只能引用插件 ID 和固定版本。
- 首版聚焦普通片段播放及资源重试。续播存档、拖动进度后的剧情回滚、无缝切片、任意第三方代码分发、插件市场和 React 适配包另行立项。制作端本轮可通过已有节点 patch API 保存插件配置，界面验收聚焦试播。

## 首版插件基础库

- 平台插件统一使用 `@dreamloom/wrangler-plugin-sdk`。图形基线为原生 DOM/CSS 与 Canvas 2D，可用内联 SVG 图标。可操作控件优先用原生按钮，点击、键盘和触控沿用浏览器事件。插件样式限定在实例容器内。
- 平台插件产物打包自身代码和用到的 SDK 工具。GSAP 是首版唯一的可选第三方运行时，由平台固定 `3.15.1` 并单独发布。插件通过目录声明 `gsap` 依赖，播放器在访问对应节点时加载并注入共享模块。播放器和插件包都保持零 GSAP 静态依赖，走廊样片全程无 GSAP 请求。
- SDK 统一提供媒体时间、画面坐标、DPR、减少动态效果和清理契约。来电卡由播放器按帧提供媒体时间，暂停、隐藏或销毁时停止连续更新。插件的浏览器支持范围跟随播放器，首版自动化验收使用现有 Chromium。
- PixiJS 和 Three.js 留作后续扩展，分别面向复杂二维和三维交互。宿主注册的本地替换渲染器可以复用宿主已有依赖，仍通过同一渲染器契约接入。

## 文件与依赖

| 位置 | 职责 |
| --- | --- |
| `packages/wrangler/src/{manifest,index}.ts` | 播放清单的插件引用类型与结构验证 |
| `packages/wrangler/src/interaction.ts` | 现有渲染器协议、画面坐标 |
| `packages/wrangler-plugin-sdk/src/{index,geometry,canvas}.ts` | 插件导出契约、坐标和 Canvas 工具 |
| `packages/wrangler-player/src/{index,player-view,stage,controls,plugin-catalog,plugin-host}.ts` | 公共 API、播放器实现、默认舞台与控件、插件解析与生命周期 |
| `packages/wrangler-player/src/style.css` | 可独立引入的播放器样式，选择器限制在组件根内 |
| `packages/wrangler-plugin-runtimes/src/gsap.ts` | 平台构建入口，输出独立的 GSAP 浏览器模块 |
| `packages/wrangler-plugin-incoming-call/src/index.ts` | 从现有 playground 迁出的 Canvas 来电卡 |
| `packages/wrangler/test/consumer-fixture/` | 仓外消费端 fixture、现有媒体与样片、浏览器测试 |
| `packages/script-core/src/interactive-project.ts`、`apps/web/src/interactive/film-playback.ts` | 创作配置存储与制作数据到播放清单的投影 |
| `apps/web/src/views/InteractiveProjectView.tsx`、`apps/web/src/interactive/InteractivePlayPanel.tsx` | 制作端试播宿主、变量和剧本侧栏 |
| `scripts/test-wrangler-player-consumers.mjs` | 组装发布产物、启动测试插件站点、执行独立安装与浏览器验收 |

播放器依赖 Wrangler，并通过 SDK 类型使用插件协议。SDK 对 Wrangler 的依赖限于类型，插件入口打包 SDK 的绘制工具。`script-core` 保持独立，Web 宿主负责投影与 Loro 同步。播放器、SDK 和媒体绑定可在 Node 导入，浏览器对象在实际挂载时读取。各包声明正确的 ESM 和类型导出。播放器显式导出 `./style.css`，并在包元数据中保留该 CSS 的副作用。Webpack 或 Vite 等宿主按自己的方式引入样式。

## 公共接口

```ts
// @dreamloom/wrangler
type FilmPluginValue =
  | null | boolean | number | string
  | FilmPluginValue[] | { [key: string]: FilmPluginValue }

type FilmPluginRef = {
  id: string
  version: string
  config: { [key: string]: FilmPluginValue }
}

// FilmNode 新增 interactionPlugin?: FilmPluginRef

// @dreamloom/wrangler-plugin-sdk
type GsapTimeline = {
  to(target: object, vars: Record<string, unknown>, position?: number | string): GsapTimeline
  totalTime(seconds: number, suppressEvents?: boolean): GsapTimeline
  kill(): void
}

type PluginRuntimeMap = {
  gsap: {
    timeline(options: { paused: true; repeat?: number; yoyo?: boolean }): GsapTimeline
  }
}

type PluginRuntimeId = keyof PluginRuntimeMap

type PluginMountContext<Config> = InteractionMountContext<Config> & {
  runtimes: Readonly<Partial<PluginRuntimeMap>>
}

type WranglerInteractionPlugin<Config> = {
  apiVersion: 1
  parseConfig(input: unknown): Config
  renderer: {
    mount(context: PluginMountContext<Config>): InteractionRendererHandle
  }
}

// @dreamloom/wrangler-player
type PluginCatalog = {
  resolve(ref: Pick<FilmPluginRef, 'id' | 'version'>, signal: AbortSignal):
    Promise<{ moduleUrl: URL; requires?: readonly PluginRuntimeId[] } | undefined>
  resolveRuntime?(id: PluginRuntimeId, signal: AbortSignal):
    Promise<{ version: string; moduleUrl: URL } | undefined>
}

type FilmPlayerViewOptions = {
  container: HTMLElement
  manifest: FilmManifestV1
  resolveMedia: MediaResolver
  startAt?: NodeRef
  muted?: boolean
  fit?: 'contain' | 'cover'
  pluginCatalog?: PluginCatalog
  trustedPluginOrigins?: readonly string[]
  renderers?: Readonly<Record<string, WranglerInteractionPlugin<unknown>>>
  mountControls?: (context: FilmPlayerControlsContext) => () => void
  postClipChoices?: 'stage' | 'external'
  labels?: Partial<FilmPlayerLabels>
}

type FilmPlayerView = {
  start(startAt?: NodeRef): void
  restart(): void
  play(): Promise<void>
  pause(): void
  retry(): void
  choose(edgeId: string, visit: VisitToken): boolean
  snapshot(): FilmPlayerViewState
  subscribe(listener: (state: FilmPlayerViewState) => void): () => void
  dispose(): void
}

type FilmPlayerViewState = {
  film: FilmPlayerSnapshot | undefined
  mediaStatus: VideoVisitStatus | 'idle'
  paused: boolean
  mediaTimeMs: number
  durationMs: number | undefined
  pluginIssue: {
    ref: Pick<FilmPluginRef, 'id' | 'version'>
    code: 'not-found' | 'untrusted-url' | 'load-failed' | 'incompatible'
      | 'invalid-config' | 'renderer-failed' | 'not-ready' | 'runtime-unavailable'
  } | undefined
}

type FilmPlayerControlsContext = {
  container: HTMLElement
  player: Pick<FilmPlayerView, 'start' | 'restart' | 'play' | 'pause' | 'retry' | 'snapshot' | 'subscribe'>
}

type FilmPlayerLabels = {
  start: string
  play: string
  pause: string
  retry: string
  choices: string
  actions: string
  unnamedChoice: (index: number) => string
  selectedChoice: (label: string) => string
  mediaFailed: string
  autoplayBlocked: string
  emptyStage: string
  diagnostic: (code: FilmDiagnostic['code']) => string
}

declare function createFilmPlayerView(options: FilmPlayerViewOptions): FilmPlayerView
```

`createFilmPlayerView()` 返回空闲的舞台。`start()` 从传入的节点、初始 `startAt` 或清单入口（按此优先级）创建新运行，`restart()` 从当前运行的起点重新开始。`play()` 恢复当前媒体，空闲时开始影片。`subscribe()` 注册时立即通知，随后按状态变化通知，返回取消订阅函数。`dispose()` 幂等清理订阅、控件、舞台、视频和插件实例。外部片尾选项用 `choose()` 传入当时的访问 token。

`renderers` 按 `id@version` 查找，宿主注册项优先于远程目录。用同一个 SDK 契约包装本地替换项，本地替换项自行使用宿主的依赖，播放器传入空的 `runtimes`。片中语义仍由绑定到当前访问的 `dispatch` 执行。默认文案覆盖全部反馈，应用可传部分翻译。制作端可以把片尾选择放在已有的剧本侧栏。

## 任务 1 — 播放清单和创作配置

**文件**：修改 `packages/wrangler/src/{manifest,index}.ts`、`packages/wrangler/test/manifest.test.ts`、`packages/script-core/src/{interactive-project,index}.ts`、`packages/script-core/test/interactive-project.test.ts`、`apps/web/src/interactive/film-playback{,.test}.ts`。检查 `packages/script-core/src/drama.ts` 的 `updateInteractiveNode` 序列化路径，只有持久化测试发现遗漏时才修改。

- [ ] 给现有来电节点增加以下可选字段。内容以原 outgoing edge ID 为准。清单保持 `schemaVersion: 1`，旧片直接用默认 UI。既有 V1 播放器采用严格校验，带新字段的影片需要新版 Wrangler。

```json
{
  "interactionPlugin": {
    "id": "incoming-call",
    "version": "1.0.0",
    "config": {
      "callerName": "林遥",
      "avatarText": "遥",
      "leftEdgeId": "decline-call",
      "rightEdgeId": "answer-call"
    }
  }
}
```

- [ ] Wrangler 用严格 Zod 对象，ID 规则为 `^[a-z][a-z0-9-]{0,63}$`，首版版本格式为三段十进制版本 `^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$`。配置必须是 JSON 对象，可嵌套数组和 JSON 值，数字必须有限。顶层未知字段如 `moduleUrl` 拒绝。`validateFilmRelease` 增加 `invalidInteractionPlugin`，指向绑定在结局节点或无片中窗口/动作的节点上的引用。草稿允许暂未完成的绑定。运行时可忽略无有效片中交互的引用。
- [ ] `script-core` 定义自己的创作字段和 JSON 校验，加入场景节点及其 patch，沿用现有 Loro 数据容器。旧数据中字段可缺省，jump 节点不能写入此字段。`toFilmManifest()` 深拷贝并投影引用；插件专有配置由 SDK 插件在加载时校验。复用已有 `session.updateInteractiveNode(ref, { interactionPlugin })` 保存与删除。
- [ ] 先添加匹配以下预期的测试，再跑到通过：旧片可解析、新字段保留、`latest` 和额外 `moduleUrl` 被拒绝、合法配置可在项目快照往返后投影、修改创作配置不会影响已捕获的清单。

```sh
node scripts/with-temp-dir.mjs vitest run --root packages/wrangler --config vitest.config.ts
node scripts/with-temp-dir.mjs vitest run --project script-core packages/script-core/test/interactive-project.test.ts
pnpm --filter @dreamloom/web test -- src/interactive/film-playback.test.ts
```

## 任务 2 — 播放器组件与默认体验

**文件**：创建 `packages/wrangler-player/{package.json,tsconfig.json,vitest.config.ts,README.md}`、`src/{index,player-view,stage,controls}.ts`、`src/style.css` 和 `test/player-view.test.ts`。使用仓库现有 jsdom 测试环境。以消费者 fixture 的媒体绑定管理为迁移起点，以制作端的访问切换、重试和缺素材反馈补齐边界。

- [ ] 新组件拥有唯一的 `FilmPlayer`，将 `bindVideoVisit` 的 `onTime`、`onChoose`、`onAction` 和 `onEnded` 转给该实例。按 `runId + visit` 绑定视频；重试用新元素和同一媒体票据，等待新绑定就绪。切换节点、重开、卸载时清理旧绑定。片尾原节点仍在等待选择时保持末帧。媒体状态由当前绑定报告，旧绑定的回调作废。
- [ ] 用宿主容器挂载舞台与控制区域。初始显示开始按钮，运行中提供暂停、恢复、重试和时长。默认舞台用可聚焦按钮渲染 `options` 和 `actions`，保留 `prompt`、`choiceStyle`、已选反馈和结局。拒绝播放时显示可直接发起播放的按钮。影片没挂媒体时显示诊断；有文字节点或片尾选择时按运行时演进。所有按钮使用同一票据校验，默认原生 controls 关闭。
- [ ] `mountControls` 获得独立的画面外容器，默认控制只在没有覆盖器时挂载。播放器提供 `postClipChoices: 'external'` 给制作端复用其侧栏。`durationMs` 未知时为 `undefined`；插件故障和媒体故障各走自己的反馈。订阅事件包含运行状态、媒体时钟和播放状态，React 宿主可只消费需要的部分。
- [ ] 单测覆盖空闲挂载、外置控件、片中选择与动作、自然片尾、媒体重试、`startAt`、旧回调作废与注销。所有测试通过后构建包。

```sh
node scripts/with-temp-dir.mjs vitest run --root packages/wrangler-player --config vitest.config.ts
pnpm --filter @dreamloom/wrangler-player... build
```

## 任务 3 — 插件 SDK、动态加载与回退

**文件**：扩展 `packages/wrangler/src/{interaction,web}.ts`；创建 `packages/wrangler-plugin-sdk/{package.json,tsconfig.json,README.md}`、`src/{index,geometry,canvas}.ts`；新增 `packages/wrangler-player/src/{plugin-catalog,plugin-host}.ts` 和 `test/{plugin-catalog,plugin-host,geometry}.test.ts`。

- [ ] SDK 复用 `InteractionRenderer`、帧、意图和结果类型。扩展帧的 `viewport`，保留既有 `width`、`height`、`pixelRatio`，增加 `videoRect` 和 `visibleVideoRect`。两个矩形都用相对舞台的 CSS 像素 `{ x, y, width, height }`，元数据未就绪时为 `undefined`。新增 `videoPointToStage(videoRect, { x, y })` 和 `resizeCanvas(canvas, { width, height, pixelRatio })`，后者仅在物理尺寸改变时重设 backing store。插件作者用 TS 或带类型检查的 JS 写渲染器。
- [ ] 画面定位按居中 `contain`/`cover` 计算，分别用 `Math.min`/`Math.max` 选缩放比，再用舞台边界与完整 `videoRect` 求交集得到 `visibleVideoRect`。控制区不参与坐标计算。用 `ResizeObserver`、媒体元数据、时钟与暂停事件更新帧。Canvas 按 CSS 尺寸和 DPR 绘制，画面外层不吞指针事件，实际控件启用指针与键盘交互。验算 `1920×1080` 视频在 `400×600` 舞台内 `contain` 的高度 `225`、`y = 187.5`；`cover` 的可见矩形是整个舞台，完整视频矩形水平超出舞台。全屏针对包含视频与浮层的舞台元素。
- [ ] 默认目录从相对宿主 `document.baseURI` 的 `./wrangler-plugins/catalog.json` 加载，第一次遇到插件时请求。宿主可传自己的 `PluginCatalog`。目录结构用下例，发布端将相对地址解析到目录 URL，播放器将其规范化并校验允许的协议与 origin 后再加载。默认接受宿主同源 HTTPS，HTTP 只用于本地回环开发；独立站点由部署方明确配置到 `trustedPluginOrigins`。目录和插件文件由可信部署方控制，模块入口和依赖资源采用不可变版本路径，部署端避免把可信入口重定向到未经审核的站点。

```json
{
  "schemaVersion": 1,
  "runtimes": {
    "gsap": {
      "version": "3.15.1",
      "moduleUrl": "./runtimes/gsap/3.15.1/gsap.mjs"
    }
  },
  "plugins": [
    {
      "id": "incoming-call",
      "version": "1.0.0",
      "moduleUrl": "./incoming-call/1.0.0/plugin.mjs",
      "requires": ["gsap"]
    }
  ]
}
```

- [ ] 用原生 `import(moduleUrl.href)` 保留运行时寻址，构建后确认宿主产物仍动态请求地址。目录的 `runtimes` 和条目的 `requires` 可缺省，影片清单仍只引用插件版本和配置。遇到插件引用时解析该插件，只对 `requires` 中的运行时 ID 调用 `resolveRuntime()`。平台目录中的同一 ID 只有一份固定版本映射，模块入口与运行时入口经过相同来源校验；两者可以并行导入。运行时模块导出 `default` 及 `version`，校验版本与目录一致、`default.timeline` 可调用后，按 ID 注入 `PluginMountContext.runtimes`。
- [ ] 加载器按规范化 URL 缓存成功结果与正在进行的导入。同一播放器反复访问来电节点复用同一个 GSAP 对象。目录查找失败可在下次访问重试，目录请求可取消。`import()` 发出后，退出节点会使对应结果失效。每次异步返回和挂载前都核对访问 token；已挂载实例的 `dispatch` 同样校验 token。
- [ ] 模块契约是 `export default { apiVersion: 1, parseConfig, renderer }`。校验形状和版本，调用 `parseConfig` 后才挂载。第一次有可用片中交互时锁定本次访问的呈现模式：就绪用插件，仍加载或有错误就用默认控件。之后重新进入同一节点可以选用已就绪的插件。窗口暂时关闭时隐藏插件并给空帧，退出本次访问时释放实例。挂载、更新抛错时捕获，释放实例、移除独立容器并切到默认控件。此时保持当前影片、变量和待结算选择。
- [ ] `pluginIssue` 区分目录无记录、来源拒绝、加载失败、API 版本不匹配、配置无效、渲染失败和窗口开启时未就绪。声明的运行时未注册、模块导入失败、导出无效或版本不匹配时报告 `runtime-unavailable`，并走默认按钮；运行时来源拒绝继续报告 `untrusted-url`。制作端显示诊断，消费端继续完成正常片尾。关窗、变更访问或卸载时清理画面更新、事件、DOM 与目录查找。插件内部只提交 `choose` 和 `trigger`，时间从绑定的视频读取。

```ts
// 回退锁定用例的关键断言
showAvailableInteraction()
expect(stage.querySelector('[data-wrangler-default-interaction]')).not.toBeNull()
resolveDelayedModule(compatiblePlugin)
await flushModuleLoad()
expect(compatiblePlugin.renderer.mount).not.toHaveBeenCalled()
```

用受控 Promise 与模拟媒体事件实现回退测试。另外验证错误配置、拒绝来源时不会调用相应 importer、晚到或卸载的模块不会挂载、挂载或更新异常时保留剧情状态，以及本地覆盖优先。用两个都声明 `gsap` 的插件引用断言同 URL 只导入一次，两个挂载收到同一个 GSAP 对象。无 `requires` 的插件不会调用 `resolveRuntime()`。

```sh
node scripts/with-temp-dir.mjs vitest run --root packages/wrangler-player --config vitest.config.ts
pnpm --filter @dreamloom/wrangler-player... build
```

## 任务 4 — 独立来电卡与两端接入

**文件**：创建 `packages/wrangler-plugin-incoming-call/{package.json,tsconfig.json,tsup.config.ts,README.md}`、`src/index.ts`、`packages/wrangler-plugin-runtimes/{package.json,tsconfig.json,tsup.config.ts}` 和 `src/gsap.ts`。修改 `packages/wrangler/test/consumer-fixture/{index.html,main.ts,manifest.json,playground.css,playback.spec.ts,playwright.config.ts}`、`packages/wrangler/test/playground.vite.config.ts`、`packages/wrangler/{package.json,README.md}`、`apps/web/{package.json,vite.config.ts}`、`apps/web/src/views/InteractiveProjectView.tsx`、`apps/web/src/interactive/InteractivePlayPanel{,.test}.tsx`、`apps/web/e2e/interactive-film-game.spec.ts` 和 `pnpm-lock.yaml`。必要时同步更新 Web 的 Vitest 解析和 TypeScript 路径配置。

- [ ] 把 `packages/wrangler/test/consumer-fixture/incoming-call-renderer.ts` 的来电卡迁入独立包，连同插件使用的样式、读屏标题、可聚焦的 HTML 按钮、DPR 和减少动态效果支持。配置校验要求 `callerName`、`avatarText` 以及两个不同的非空选项 ID。配置引用当前帧不存在的选项时不可派发该选项。Canvas 只绘制，键盘和辅助技术通过对应的 HTML 按钮操作。插件配置有误时按任务 3 回退。原 HTML 来电模式可作为 demo 的宿主覆盖器继续演示。
- [ ] 创建私有构建包 `@dreamloom/wrangler-plugin-runtimes`。仅该包声明精确依赖 `"gsap": "3.15.1"`。`src/gsap.ts` 以 `import { gsap } from 'gsap'` 作为唯一库入口，导出 `default gsap` 和 `version = gsap.version`。用 tsup 把该依赖内联成 `dist/gsap.mjs`，按目录示例部署到版本化路径。来电包单独构建 `dist/plugin.mjs`，只把自身代码与 SDK 工具打入产物。两个应用均通过目录加载来电插件和共享运行时。
- [ ] 来电卡通过 `context.runtimes.gsap` 创建两条实例专属的暂停时间线，分别编排一次入场和循环脉冲，用数值对象驱动原生 Canvas 绘制。目录遗漏 `requires` 导致缺少 `gsap` 时，挂载抛出明确错误，由播放器切换至默认按钮。记录该访问第一次显示来电卡的媒体时间 `openedAtMs`。`update(frame)` 以 `totalTime(Math.max(0, frame.mediaTimeMs - openedAtMs) / 1000, true)` 更新两条时间线后绘制。暂停用同一时间位置保持画面，恢复时继续沿媒体时间推进，同一次访问不重建时间线。减少动态效果模式直接绘制静态状态。退出访问时用 `kill()` 回收该实例的时间线。
- [ ] 在任务 2 的视频舞台接入连续渲染帧。仅在视频播放且来电等插件可见时调度，逐帧读取实际视频 `currentTime`，把时间交给插件；播放状态、寻址和尺寸变化仍可发送单次帧。局部连续渲染不向宿主订阅者发每帧通知。暂停、隐藏、结束、重试或销毁时停止连续调度。移除原 Canvas 来电卡用 `performance.now()` 推算媒体时间的逻辑。
- [ ] 消费 fixture 的 `main.ts` 改为创建 `createFilmPlayerView()`，用媒体地址映射实现 `resolveMedia()`。保留样片切换、上方说明和下方/侧栏的试播节点、故障开关、变量与路径。把原先叠画面、路由交互、结束和媒体重试的实现交给组件。确保本地 `pnpm --filter @dreamloom/wrangler playground` 仍能运行，先构建播放器与插件，把产物部署到 dev server 可访问的静态目录，再启动现有 fixture。
- [ ] `InteractiveProjectView` 保留 `captureFilmPlayback()` 和支撑剧本/导航的视图状态，唯一运行实例改由播放器视图持有。React 用 ref 挂载组件，订阅 snapshot，退出 Play 时 dispose。通过已有资产存储解析 `resolveMedia`，起播和重开使用组件方法。制作端可继续从侧栏派发片尾选择。移除现在 `InteractivePlayStage` 内重复的 `<video>`、`bindVideoVisit`、选择与动作转发。保持 Preview 或未进入 Play 时的影视素材界面行为。同步更新制作端组件测试。
- [ ] 新增制作端 E2E。在 `saveGraph()` 的构建函数里用 `addNode(session, flow, '来电测试', '手机响起。', { media: { kind: 'video' }, choiceWindow: { openAtMs: 600, closeAtMs: 4800 }, interactionPlugin: { id: 'incoming-call', version: '1.0.0', config: { callerName: '林遥', avatarText: '遥', leftEdgeId: 'decline-call', rightEdgeId: 'answer-call' } } })` 和 `addEdge(... '接听', 0, { id: 'answer-call' })`、`addEdge(... '拒接', 1, { id: 'decline-call' })` 写入节点与出口，刷新后打开 Play，确认请求独立模块、Canvas 浮层渲染、按钮可操作、片尾切换，再从该节点启动新试播。已有走廊变量动作测试继续通过。

```sh
pnpm --filter @dreamloom/wrangler-plugin-runtimes build
pnpm --filter @dreamloom/wrangler-plugin-incoming-call... build
pnpm --filter @dreamloom/wrangler-player... build
pnpm --filter @dreamloom/web lint
pnpm --filter @dreamloom/web test -- src/interactive/InteractivePlayPanel.test.tsx src/interactive/film-playback.test.ts
```

## 任务 5 — 仓外打包与双宿主浏览器验收

**文件**：新增 `scripts/test-wrangler-player-consumers.mjs`，更新 `packages/wrangler-player/README.md` 及消费 fixture 的 Playwright 配置，复用 `prepare-media.mjs` 生成真实 WebM。

- [ ] 脚本在仓库 `.tmp/` 分配独立运行目录，在 `try/finally` 中清理本次目录和服务。分别打包 Wrangler、SDK 和播放器的 tarball，在复制的消费 fixture 中用 `file:` 安装三份真实产物，检查依赖仅指向安装包且 ESM、类型和样式导出可解析。消费 fixture 运行自己的类型检查和 Vite 生产构建。无需 DreamHorse 服务即可执行消费测试。
- [ ] 另开插件静态站点，支持正确 JavaScript MIME 与 CORS。它提供目录、`plugin.mjs`、固定版本的 `gsap.mjs` 及关联资源。消费端生产产物和 DreamHorse Web 测试都请求该站点上相同的插件与 GSAP URL，跨域测试注入对应目录和受信 origin。另跑消费端默认目录用例，在消费部署的同源静态路径提供同样的目录与产物，应用入口只传 `container`、`manifest`、`resolveMedia`。
- [ ] 启动浏览器前保留来电模块的 SHA-256，测试中断言请求状态、实际的 Canvas 节点和可交互按钮，记录双方请求的模块 URL；同时检查两个应用构建产物都未内嵌来电渲染器。生产消费 fixture 固定构建一次，再部署一个可辨认的 `1.0.1` 插件产物和目录，在运行时读取指向新版的影片清单；以相同的应用产物再次播放。断言新版 URL 和可见标记，确认应用文件哈希不变。保留旧版本条目与 `1.0.0` 清单回放。
- [ ] 用构建器的依赖清单校验播放器、两个宿主与 `plugin.mjs` 均无 GSAP 输入或静态导入，GSAP 只出现在独立 `gsap.mjs`。记录两个模块的原始与 gzip 字节数。用同一浏览器页面重开来电并断言仍使用同一 GSAP URL，累计只有一次该模块请求。另开空缓存浏览器上下文播放完整走廊样片，断言零 GSAP 请求，包含导航和起播前的预加载阶段。
- [ ] 在消费端与制作端来电测试里，先确认 Canvas 动效已开始，再操作画面外暂停按钮。用 Canvas 前景像素的哈希或可观察绘制属性确认：暂停期间跨过多个渲染帧，媒体时间和绘制值保持原位；恢复后两者继续变化，Canvas 实例保持不变。单测用受控帧验证时间线从当前媒体时间继续、关闭和卸载停止调度。另对 `gsap.mjs` 模拟 404，断言默认接听／拒接按钮仍可完成剧情。
- [ ] 在消费 fixture 保留并复跑接听、拒接、无人接听、暂停、走廊变量、从节点起播和媒体重试。新增受控延迟的模块回退和插件地址 404 测试，均可用默认按钮完成剧情。迟到的脚本在本次访问期间不会把按钮换成 Canvas。制作端至少覆盖首次播放、重开和从节点试播，失败诊断至少有一条用例。
- [ ] 新脚本支持 `--target=consumer`、`--target=authoring` 与无参数全跑。`authoring` 通过 `playwright.app.config.ts` 启动真实 Web/Server，在测试服务配置中注入插件目录与受信 origin，使用生产插件产物，不依赖开发 Vite 对插件源码的解析。需要 Playwright Chromium、FFmpeg `libvpx`、可用的 pnpm store 或 registry。已有全套 Web E2E 若失败，比较同一环境下的基线并记录失败归属。

```sh
node scripts/with-temp-dir.mjs node scripts/test-wrangler-player-consumers.mjs --target=consumer
node scripts/with-temp-dir.mjs node scripts/test-wrangler-player-consumers.mjs --target=authoring
pnpm --filter @dreamloom/wrangler \
  --filter @dreamloom/wrangler-player \
  --filter @dreamloom/wrangler-plugin-sdk \
  --filter @dreamloom/wrangler-plugin-incoming-call \
  --filter @dreamloom/wrangler-plugin-runtimes \
  --filter @dreamloom/script-core \
  --filter @dreamloom/web lint
pnpm run test:e2e:app
git diff --check
```

交付时按消费端、制作端、完整 E2E、lint 分别给出真实命令、退出状态和用例通过/失败/跳过数量。附两端实际请求的来电与 GSAP 模块 URL、走廊的 GSAP 请求计数、来电暂停与恢复测试结果，以及独立安装、产物版本、SHA-256 和同一应用构建切换插件版本的结果。
