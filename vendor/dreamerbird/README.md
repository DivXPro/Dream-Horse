# DreamBird SDK 候选包

studio.4 新增几何和静态场景资源的可逆历史。恢复旧版本时须配套使用升级前的历史数据。WASM ABI 和 Worker 协议保持不变。

本轮 Workbench 源码对应 DreamBird `d2a693457`。通过 `issuerHistory` 将指定委托产生的编辑放入授权用户的撤销历史，审计仍保留 Agent 身份。结构编辑与同事务属性变更共用对象和轨道快照。升级时须同步部署宿主和服务端。

本目录收录 `@dreamerbird/core`、`@dreamerbird/react`、`@dreamerbird/r3f`、`@dreamerbird/dataverse` 与 `@dreamerbird/workbench` 的 2.10.0-rc.1 候选 tarball。根 `package.json` 通过 `pnpm.overrides` 引用这些归档，`pnpm-lock.yaml` 保存摘要，不依赖本地软链接。

当前 Workbench 归档为 `dreamerbird-workbench-2.10.0-rc.1-studio.4.tgz`，大小 45,186,948 bytes，SHA-256 `4738b6f1d88823eebd1ac07509b79f83de12e6fc89bf46c2acb61efd59ce8449`，SHA-512 base64 `feNLtVJMMJIduI3lqbztJ1XPIhGyvVvLkg6MYbJ/cCKrbHyjJ19GewDz/a4HmNeOpUybgHLqWPLGqXnqXuXKRw==`。根 `package.json` 不含 `pnpm.patchedDependencies`，宿主不通过 pnpm 补丁修改 Workbench 包内容。

Workbench 归档由 DreamBird `packages/workbench` 的 2.10.0-rc.1 候选构建生成，包内已包含异步权威端 `createAsyncSharedAuthority`、关键帧分量曲线 `componentCurves`、无骨骼外置模型的 rig 推导缓存、空或稀疏姿势按骨架静止姿态补齐、共享 FK/IK 布尔 `limits` 与旋转目标、对象与路径片段的跨重开可逆历史等修复。归档内 `dist/collaboration.mjs` 的 SHA-256 为 `5f719867a4ed793e34a7562bb1dfba055e726f1345dd3c9652fd3bf90cd5346f`，`dist/scene/modeling/kernel.wasm` 的 SHA-256 为 `fc022e10fd895f3308e63cdd8e1bb61162e626d56b36d82e4c756764f8b2bd11`，`dist/scene/modeling/modeling.worker.js` 的 SHA-256 为 `d67e4e0fdb1c89b349b186ae73ab3ac6ba8e0c55c44340231331e03591e7960e`；安装后的文件与 DreamBird 构建产物一致。

当前 2.10.0-rc.1 要求 ABI 25 的 `kernel.wasm` 与 Worker 协议 26 配套加载，不能与 ABI 24 混用。桌面端将服务端依赖中的 `kernel.wasm` 复制为 `server-resources/stage-kernel.wasm`，并通过 `DREAMLOOM_STAGE_KERNEL_PATH` 指定；服务端也优先读取该变量，未设置时解析 `@dreamerbird/workbench/collaboration/kernel.wasm`。Web 与桌面编辑器保留单例配置，Vite 保留模块去重和静态资源路径。

## 升级验证

1. 在 DreamBird 运行 `pnpm --filter @dreamerbird/workbench build:scene`。比较 `packages/workbench/dist/collaboration.mjs`、`dist/scene/modeling/kernel.wasm` 与 `dist/scene/modeling/modeling.worker.js` 的 SHA-256，确认与 Workbench tarball 及安装后的 `@dreamerbird/workbench` 一致。同步更新 `vendor/dreamerbird/` 下五个 tarball，保持所有消费者使用同一版本。
2. 在 DreamLoom 根目录运行 `pnpm install --frozen-lockfile`，确认 `pnpm-lock.yaml` 的 SHA-512 integrity 与 tarball 一致。将五个 tarball 放入仅声明这些依赖的隔离临时目录，显式声明匹配的 peer 依赖版本，使用已填充的 pnpm store 执行 `pnpm install --offline --frozen-lockfile --ignore-workspace --ignore-scripts` 验证离线安装，并核对安装后的 `collaboration.mjs`、`kernel.wasm` 与 Worker 哈希；空 store 环境需先联网填充一次依赖。
3. 按[集成说明](../../docs/dreambird-integration.md#候选迁移与回滚)检查迁移、ABI 25 与 Worker 26 配套及回滚步骤，按[协作编辑与验收](../../docs/stage-collaboration.md)运行协议 3 的 `stage-sharing.mts` 与协议 4 的 `stage-protocol4.mts`、`p41-consistency.mts`、`p41-capabilities.mts`，要求进程退出码为 0。

## Assets

Web 构建将 Workbench 发布的 `assets/` 目录复制到 `/camera-studio-catalog/`，Vite 开发服务器提供同一路径。Web 与桌面编辑器将该 URL 作为 `assets.baseUrl` 传入。

两个编辑器都注册 DreamHorse 模型选择器。文件夹、搜索与内置短名称使用 Workbench 目录和翻译；宿主将 `apps/web/src/stage/modelNamesJa.ts` 中的日文模型名称注册到共享 Workbench 字典。选择器向 Workbench 发送所选文件批次，使 glTF 文件能够解析伴随的缓冲区和纹理，FBX 加载器也可解析同批选择的外部贴图并等待解码完成。Workbench 在两个编辑器中渲染姿态选择器、模型路径轨道和漫画预览控件。

Draco 文件由 `apps/web/public/draco/` 提供并可通过 `/draco/` 访问。更新 `three` 或 `draco3dgltf` 时，检查随仓库分发的 Draco 文件与运行时版本匹配。`test/reproducible-build.test.ts` 校验 `draco3dgltf` 提供的两个 WASM 文件。

## 许可证说明

Workbench 声明 Apache-2.0。分发包与资源时保留 tarball 内的 `LICENSE`、`LICENSE.*` 文件以及 `NOTICE.scene.md` 等第三方声明文件。
