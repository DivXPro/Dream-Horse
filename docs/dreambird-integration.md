# DreamBird 2.4 在摄影棚中的集成

## 依赖与升级

本次使用 npm 上的 Core、Workbench 和 Dataverse 2.4.0。Workbench 声明依赖 @dreamerbird/react 和 @dreamerbird/r3f 2.4.0，集成时这两个包在 npm 最新可用版本为 2.3.3。DreamBird 仓库 v2.3.3 到 v2.4.0 的 packages/react 和 packages/r3f 仅更新了版本号。根 package.json 的 pnpm.overrides 暂时解析到 2.3.3 并统一 Core 和 Dataverse 实例。两个适配包发布后一起移除这五条覆盖配置、重建锁文件，运行 Web 的 test/reproducible-build.test.ts 验证实例一致。

Workbench 的 2.4.0 补丁包含以下改动。

- Agent 接管时，在对应 project 和当前命令的有效期内允许建模能力检查与写入，取消后失效。
- 切换姿势会话时注销旧角色的 Rig，避免回调指向上一个人物。局部和全身 IK 使用 SDK 自带的 mode。
- ModelTool、ModifierEditor 从已发布的 runtime 导入 BasicNumberInput，原路径在 npm 包中缺失。

- 从 DreamBird v2.5.0 同步 observe 捕获、放置对象登记及首屏就绪修复。

升级时逐项核对上述改动。保留 Vite 对 @camera-sdk 的预构建排除，避免开发环境把取景器和宿主的渲染上下文拆成两个实例。

## 一次取图

在已打开的摄影棚中，支持图片的聊天模型可以调用 `preview_camera_studio_frames({sceneId, observe: "scene"})`。一次只取一个时间点，默认用 Agent 播放头。observe、cameraId 和 view 互斥。返回给模型的是一张动态拼图。仅 observe 支持 quality，draft、standard（默认）、high 每格分别为 256、512、768 像素。JPEG 和 WebP 转码保留原始尺寸。每次观察只返回一张图片，工具回执只包含场景、机位和时间，不发送像素数组、机位清单或采样结果。普通单机位预览仍为 640×360。

底层调用 `api.exports.captureFrame({camera: {observe: "object model:Desk"}, timeMs: 0, quality: "standard"})`，通过原有 jobs 接口取得 PNG。命令属于只读预览，不走编辑场景的 executePipe。详见摄影棚 Skill 的 scene-layout.md。升级至 Workbench 2.5.0 或更高正式版本后移除对应补丁并重建锁文件。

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
