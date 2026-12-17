# DreamBird 2.7.0 在摄影棚中的集成

## 依赖与升级

Core、Workbench、Dataverse、React 和 R3F 适配包统一使用 npm 的 2.7.0。取景、首屏登记、原生建模授权和数值输入框修复已由 SDK 提供。保留姿势会话补丁，用于切换角色时注销旧 Rig 并在 Agent 接管期间保留本地 IK 会话的收尾逻辑。另在 Workbench 的 commands 和 meshObjects 中传递建模租约。只有带 SDK 写入守卫的精确提交可以在交互锁定时使用该项目的当前命令租约，求值后再次核对同一租约。交互预览仍受只读限制。升级时核对该补丁，保留 Vite 对 @camera-sdk 的预构建排除，避免开发环境把取景器和宿主的渲染上下文拆成两个实例。

Web 和桌面端一起部署 Workbench 的 Worker 和 kernel.wasm，二者使用 ABI 24。保留 React、Three.js、Fiber 与 Core 的实例去重。升级时同时检查锁文件、姿势会话补丁与静态资源路径。

## 建模命令

| 摄影棚工具或 operation | DreamBird 接口 | 使用要点 |
| --- | --- | --- |
| inspect_camera_studio_context | modeling.capabilities | 检查 modeling、topologyOperations、busy 与 readOnlyReason |
| inspect_camera_studio_model | modeling.inspect | 按需读取 topology 或语义 faces。宿主将 topology.mesh.generation 映射到 topology.generation |
| selectModels | selection.selectObjects | 替换会话选区，先选主对象。重新打开会话需重新选择 |
| editModifiers、editTopology | modeling.apply | 共用场景版本与对象输入哈希，拓扑编辑还需代次。join 和按 sources 分离各自独立提交 |
| editMeshes | modeling.applyMulti | 每个目标独立提供哈希、代次和操作，整批失败不提交 |
| validate_camera_studio_pipe、executePipe | pipe.validate、pipe.execute | 复用 SDK 解析、校验和执行。meshEdit 仅保证该步的原子性 |

[高级建模示例](../packages/agent-runtime/agent-skills/system/camera-studio-production/references/modeling-27.md) 覆盖来源树恢复、拓扑引用、连续边倒角、挤出、桥接、栅格填充、布尔、穿透切割和单孔修复。MCP 通过同一工具注册和命令校验，需服务为会话显式绑定无头执行器，验证签名授权含 `drama:write` 并检查成员权限。选择只在同一编辑会话内有效。辅助编辑模式的单对象限制仍适用。

## 原生建模与玻璃

Agent 接管时，宿主只在当前 project 和命令有效期内提供建模权限。取消或命令结束后授权失效。预检和执行失败时，查看回执的 `error.pipe` 获取错误码、命令、行列和已完成步骤数。

```text
玻璃板 = solid("result = box(2, 2, 0.05)") | material("#e1f6ff", roughness=0.06, metalness=0, opacity=1, transmission=0.96, ior=1.52)
```

## 一次取图

在已打开的摄影棚中，支持图片的聊天模型可以调用 `preview_camera_studio_frames({sceneId, observe: "scene"})`。一次只取一个时间点，默认用 Agent 播放头。observe、cameraId 和 view 互斥。返回给模型的是一张动态拼图。仅 observe 支持 quality，draft、standard（默认）、high 每格分别为 256、512、768 像素。JPEG 和 WebP 转码保留原始尺寸。每次观察只返回一张图片，工具回执只包含场景、机位和时间，不发送像素数组、机位清单或采样结果。普通单机位预览仍为 640×360。

底层调用 `api.exports.captureFrame({camera: {observe: "object model:Desk"}, timeMs: 0, quality: "standard"})`，通过原有 jobs 接口取得 PNG。命令属于只读预览，不走编辑场景的 executePipe。详见摄影棚 Skill 的 scene-layout.md。

## 验证

在仓库根目录运行 `pnpm install --frozen-lockfile`、`pnpm --filter @dreamloom/script-core build`，再执行下列检查。浏览器测试使用独立的临时剧目、模型和服务端数据目录。

```sh
node scripts/with-temp-dir.mjs vitest run packages/script-core/test/camera-agent.test.ts
(cd packages/agent-runtime && node ../../scripts/with-temp-dir.mjs vitest run test/camera-studio.test.ts test/runtime.test.ts)
(cd apps/desktop && node ../../scripts/with-temp-dir.mjs vitest run test/*camera*.test.ts)
(cd apps/server && node ../../scripts/with-temp-dir.mjs vitest run test/agent-skills.test.ts test/camera-exports.test.ts test/camera-studio-delegation.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage src/views/StageEditorView.test.tsx src/i18n/batch-stage.test.tsx test/reproducible-build.test.ts test/workbench-pipe.test.ts test/workbench-modeling-skill.test.ts test/workbench-kernel.test.ts)
pnpm test:e2e:app stage-editor.spec.ts stage-modeling.spec.ts
```

新增的 Agent 操作和 Pipe 示例见 [摄影棚 Skill](../packages/agent-runtime/agent-skills/system/camera-studio-production/references/workbench-24.md)。Pipe 示例测试使用 npm 包的实际解析器和执行计划，场景宿主由测试替身提供，建模示例用安装包内的 WASM 求值。浏览器验收另行验证模型加载、关键帧、保存冲突、封面、场景复用以及图片和视频附件。

## 生产资源回归

在仓库根目录运行以下命令。桌面测试通过本地令牌从桌面运行时读取打包后的 Worker 和 WASM，检查 MIME 类型，在 Node Worker 中执行实际产物并验证盒体。浏览器用例另行验证真实 Web Worker、选区与保存重开。

```sh
pnpm install --frozen-lockfile
pnpm --filter @dreamloom/script-core build
pnpm --filter @dreamloom/web build
(cd apps/desktop && DREAMLOOM_TEST_WEB_DIST=1 node ../../scripts/with-temp-dir.mjs vitest run test/modeling-assets.test.ts)
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage test/reproducible-build.test.ts test/workbench-*.test.ts)
```

## 独立 MCP 无头宿主

独立 Agent Service 默认不开启摄影棚。在受信的服务主机上安装与 `playwright-core` 兼容的 Chromium，把 `AGENT_MCP_CAMERA_BINDING_FILE` 指向仅服务账户可读的 JSON 配置。单实例绑定一个剧目、一个用户、一个会话和一个场景。以下值需替换为当前部署中的实际值。

```json
{
  "origin": "https://studio.example.com",
  "dramaId": "drama_1",
  "userId": "user_1",
  "sessionId": "session_1",
  "sceneId": "stage_1",
  "executablePath": "/usr/bin/chromium",
  "storageState": "/run/secrets/studio-browser.json"
}
```

`origin` 为提供 Web 与同源 API 的站点源，不带路径或尾斜线，只接受 HTTPS 或本机回环 HTTP。使用该用户专用的 Playwright storageState，按凭证保护，不要写入版本库。无需登录的本机实例可省略 storageState。未指定 executablePath 时使用 Playwright 对应的已安装浏览器。生产入口启用 Chromium 沙箱，主机必须支持它。更新绑定后重启服务。

系统仍需原有 MCP 委托密钥和服务地址配置。单机 CLI 在签发命令末尾显式加入 `--camera-editor` 才携带写范围。服务验证两份签名和会话权限，首次调用按需启动隔离浏览器，复用前重新检查会话归属。工具参数无法选择浏览器、切换绑定或传入凭证。并发请求在上一条命令未结束时会被拒绝。

先用 `inspect_camera_studio` 或 `validate_camera_studio_pipe` 获取当前 revision。无头宿主为每次编辑器挂载分配独立版本范围。只回传最近读取的值，不要推算，也不要将其与数据库版本或其他编辑器的版本互换。重新挂载后必须重新读取版本、输入哈希和代次。连接断开时释放浏览器，写命令不自动重放。多步 Pipe 中已完成的步骤可能保存，重试前检查当前场景。

## Worker 与长命令

几何与拓扑 Worker 首次求值限时 30 秒，复用后每次 15 秒。拓扑 Worker 的空闲回收仍为 15 秒。模型挂载和只读检查共享 35 秒等待窗口，检查传输限时 45 秒。建模长命令限时 120 秒，MCP 摄影棚工具调用预留 130 秒。超时后先重新检查场景，勿自动重放写命令。

生产 Web 构建后可运行以下专项测试。MCP 测试使用隔离的本地数据库与测试浏览器，需在可隔离测试进程的主机上运行。

```sh
(cd apps/web && DREAMLOOM_TEST_WEB_DIST=1 node ../../scripts/with-temp-dir.mjs vitest run test/workbench-worker.test.ts)
(cd apps/agent-service && DREAMLOOM_TEST_WEB_DIST=1 CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium node ../../scripts/with-temp-dir.mjs vitest run test/headless-camera.test.ts)
```
