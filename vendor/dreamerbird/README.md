# DreamBird SDK 候选包

Workbench studio.7.12 支持变换轨道打包与拆包的撤销和重做，并在恢复前校验其他作者对轨道的修改。

Workbench studio.7.11 在插入动画片段时校验裁剪区间与播放曲线，并保留轨道和片段增删、移动的个人历史。撤销和重做前检查其他作者的修改，整毫秒时间在往返转换后保持精确。

Workbench studio.7.9 支持全身 IK 多触点手脚拖动、取消与单事务重放，图层和片段混合参数支持个人历史。

Workbench studio.7.6 对齐脊柱关节，并在骨骼烘焙覆盖时保护原有姿势键。

Workbench studio.7.5 支持已有姿势轨的 IK 拖动。服务端和界面采用同一骨架映射，精确拼写优先，大小写变体出现歧义时拒绝推断。

Workbench studio.7.3 增加 UE 骨架控制点解析、已有姿势键时间匹配、跨轨道批量编辑和可撤销的动画匹配及烘焙。仅在独占烘焙可逆时单独记录历史边界。部署前备份数据库及资产，新旧服务端不要混用。运行 `node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs` 检查独立安装和宿主制品。附加参数可指定 DreamBird 的 Workbench 构建目录，逐文件核对。

Workbench studio.6.1 允许从静止姿势直接操作 FK 和全身 IK，修复旋转环拖动、全身根骨位移和跨根目标校验。Core studio.6 与 Workbench 的缓存及在线状态维护任务均可随 Node 宿主退出。部署时同步更新服务端、Web、后台 Agent 与桌面端，协议 4、WASM ABI 25、建模 Worker 协议 26 保持不变。

Core 归档为 `dreamerbird-core-2.10.0-rc.1-studio.6.tgz`，大小 188,412 字节，SHA-256 `bf5e946c4822a7cd83f25f4b7a7e5b3e9170e992c97be3aaad5f4537c0cb81c9`，SHA-512 base64 `5XXuecmwPHKMhON7GD50yaA/bMpvcExZnJqI9VvwsVBBVbR2IanviA/pfYbIWs+Eu9+GLjMvYB2Zd4FoOh1OxA==`。

studio.5 在 studio.4 基础上修复连续平面缩放与轴端等比缩放的切换，并按模型相对路径解析同名本地资源。无目录信息且存在多个同名候选时，模型导入报告解析失败，需保留路径或区分文件名。协议版本和 WASM ABI 不变。

studio.4 新增几何和静态场景资源的可逆历史。恢复旧版本时须配套使用升级前的历史数据。WASM ABI 和 Worker 协议保持不变。

本轮 Workbench 源码对应 DreamBird `6698007b5`。通过 `issuerHistory` 将指定委托产生的编辑放入授权用户的撤销历史，审计仍保留 Agent 身份。结构编辑与同事务属性变更共用对象和轨道快照。升级时须同步部署宿主和服务端。

本目录收录 `@dreamerbird/core`、`@dreamerbird/react`、`@dreamerbird/r3f`、`@dreamerbird/dataverse` 与 `@dreamerbird/workbench` 的 2.10.0-rc.1 候选 tarball。根 `package.json` 通过 `pnpm.overrides` 引用这些归档，`pnpm-lock.yaml` 保存摘要，不依赖本地软链接。

当前 Workbench 归档为 `dreamerbird-workbench-2.10.0-rc.1-studio.7.12.tgz`，大小 45,747,858 bytes，SHA-256 `67ac3587e19fb9c81ea99c30f0c0bd759aaafd2ba13dd189fef23dc97757431e`，SHA-512 base64 `ckVRh9ve8Qj7iH3XIX6xHcvO1xLcwmYL6GPrufNCQftHi+H2SDV8FW06H3HJh8ZxNEKAq5K6FTfglb54uVN02A==`。根 `package.json` 不含 `pnpm.patchedDependencies`，宿主不通过 pnpm 补丁修改 Workbench 包内容。

Workbench 归档由 DreamBird `packages/workbench` 的 2.10.0-rc.1 候选构建生成，包内已包含异步权威端 `createAsyncSharedAuthority`、关键帧分量曲线 `componentCurves`、无骨骼外置模型的 rig 推导缓存、空或稀疏姿势按骨架静止姿态补齐、共享 FK/IK 布尔 `limits` 与旋转目标、对象与路径片段的跨重开可逆历史等修复。归档内 `dist/collaboration.mjs` 的 SHA-256 为 `c88410a7d402d2e788d432c647e2dbef511dadee2dc38d154b8ea16a063d37dc`，`dist/scene/modeling/kernel.wasm` 的 SHA-256 为 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`，`dist/scene/modeling/modeling.worker.js` 的 SHA-256 为 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`；安装后的文件与 DreamBird 构建产物一致。

当前 2.10.0-rc.1 要求 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套加载，不能与 ABI 24 混用。桌面端将服务端依赖中的 `kernel.wasm` 复制为 `server-resources/stage-kernel.wasm`，并通过 `DREAMLOOM_STAGE_KERNEL_PATH` 指定；服务端也优先读取该变量，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`。Web 与桌面编辑器保留单例配置，Vite 保留模块去重和静态资源路径。

## 升级验证

在项目根目录运行 `node scripts/with-temp-dir.mjs node scripts/verify-stage-sdk.mjs`。脚本比对五个归档的锁文件摘要，在临时目录创建独立消费者，离线生成锁文件并冻结安装。它检查安装路径、权威模块入口和 WASM 编译，输出协作模块、Worker、WASM、缩放平面和关联资源解析器的 SHA-256。执行前需用 pnpm 填充依赖缓存。

1. 在 DreamBird 运行 `pnpm --filter @dreamerbird/workbench build:scene`。比较 `packages/workbench/dist/collaboration.mjs`、`dist/scene/modeling/kernel.wasm` 与 `dist/scene/modeling/modeling.worker.js` 的 SHA-256，确认与 Workbench tarball 及安装后的 `@dreamerbird/workbench` 一致。同步更新 `vendor/dreamerbird/` 下五个 tarball，保持所有消费者使用同一版本。
2. 在 DreamLoom 根目录运行 `pnpm install --frozen-lockfile`，确认 `pnpm-lock.yaml` 的 SHA-512 integrity 与 tarball 一致。将五个 tarball 放入仅声明这些依赖的隔离临时目录，显式声明匹配的 peer 依赖版本，使用已填充的 pnpm store 执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts` 验证离线安装，并核对安装后的 `collaboration.mjs`、`kernel.wasm` 与 Worker 哈希；空 store 环境需先联网填充一次依赖。
3. 按[集成说明](../../docs/dreambird-integration.md#候选迁移与回滚)检查迁移、ABI 25 与 Worker 26 配套及回滚步骤，按[协作编辑与验收](../../docs/stage-collaboration.md)运行协议 3 的 `stage-sharing.mts` 与协议 4 的 `stage-protocol4.mts`、`p41-consistency.mts`、`p41-capabilities.mts`，要求进程退出码为 0。

## Assets

Web 构建将 Workbench 发布的 `assets/` 目录复制到 `/camera-studio-catalog/`，Vite 开发服务器提供同一路径。Web 与桌面编辑器将该 URL 作为 `assets.baseUrl` 传入。

两个编辑器都注册 DreamHorse 模型选择器。文件夹、搜索与内置短名称使用 Workbench 目录和翻译；宿主将 `apps/web/src/stage/modelNamesJa.ts` 中的日文模型名称注册到共享 Workbench 字典。选择器向 Workbench 发送所选文件批次，使 glTF 文件能够解析伴随的缓冲区和纹理，FBX 加载器也可解析同批选择的外部贴图并等待解码完成。Workbench 在两个编辑器中渲染姿态选择器、模型路径轨道和漫画预览控件。

Draco 文件由 `apps/web/public/draco/` 提供并可通过 `/draco/` 访问。更新 `three` 或 `draco3dgltf` 时，检查随仓库分发的 Draco 文件与运行时版本匹配。`test/reproducible-build.test.ts` 校验 `draco3dgltf` 提供的两个 WASM 文件。

## 许可证说明

Workbench 声明 Apache-2.0。分发包与资源时保留 tarball 内的 `LICENSE`、`LICENSE.*` 文件以及 `NOTICE.scene.md` 等第三方声明文件。
