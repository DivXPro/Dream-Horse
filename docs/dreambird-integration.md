# DreamBird 2.5.1 在摄影棚中的集成

## 依赖与升级

Core、Workbench、Dataverse、React 和 R3F 适配包统一使用 npm 的 2.5.1。取景、首屏登记、原生建模授权和数值输入框修复已由 SDK 提供。仅保留姿势会话补丁，用于切换角色时注销旧 Rig。升级时核对该补丁，保留 Vite 对 @camera-sdk 的预构建排除，避免开发环境把取景器和宿主的渲染上下文拆成两个实例。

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
(cd apps/web && node ../../scripts/with-temp-dir.mjs vitest run src/stage src/views/StageEditorView.test.tsx src/i18n/batch-stage.test.tsx test/reproducible-build.test.ts test/workbench-pipe.test.ts)
pnpm test:e2e:app stage-editor.spec.ts
```

新增的 Agent 操作和 Pipe 示例见 [摄影棚 Skill](../packages/agent-runtime/agent-skills/system/camera-studio-production/references/workbench-24.md)。Pipe 示例测试使用 npm 包的实际解析器和执行计划，场景命令由测试替身响应。浏览器验收另行验证模型加载、关键帧、保存冲突、封面、场景复用以及图片和视频附件。
