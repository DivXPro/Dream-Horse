---
name: forma
description: 当用户要求用 Forma 建模，或需要为梦马桌面 3D 摄影棚定制原创静态道具、家具、门窗、布景构件及其他参数化模型时使用。
metadata:
  version: '1.2.0'
---

# Forma 静态建模

用 Forma-Pipe 编写模型的几何和材质，通过摄影棚工具直接生成并摆放。编写脚本前读 [Forma-Pipe 语法与造型配方](references/forma-pipe.md)。

## 从需求到摆放

1. 用 `inspect_camera_studio` 确定当前 3D 场景和 `revision`。用 `list_camera_studio_resources`（`kind: "model"`）查找可复用的资产。用户明确要求原创或库里没有合适模型时，制作新模型。
2. 先确定整体宽、深、高、正面和落地点，根据主轮廓选择成形方式，再按实际装配关系拆分部件。先做主体和承重结构，再补目标机位看得见的倒角、接缝和配件。用同一个脚本声明尺寸、部件和材质。每次调用都从空会话开始。
3. 调用 `create_camera_studio_forma_model`，传入 `sceneId`、当前 `expectedRevision`、物件本身的简短 `name`（如「车顶」，省略场景和上级组合名）、完整的 `script` 和世界坐标 `position: { x, y, z }`。脚本用米和 Z 向上，摆放坐标用米和 Y 向上。让落地道具的最低点位于脚本的 `z = 0`，再用 `position.y` 设置实际离地高度。
4. 首次建模时桌面端从官方 npm 下载并校验 Forma 运行包，之后可用本地缓存离线建模。独立进程以严格模式执行脚本，全部命名部件以一个内存 GLB 入库并摆放，无需手动安装 CLI 或先保存 GLB。单个 GLB 上限为 20 MiB。当前会话缺少建模工具时，请用户在桌面摄影棚中打开目标场景后继续。
5. 用回执中的 `objectId` 重新查看场景，确认对象已挂载（`mounted: true`）。有目标机位时，用 `preview_camera_studio_frames` 检查该机位的轮廓、比例和材质，再从侧面核对落地与装配。用 `assetId` 复用模型，用最新 `revision` 串行执行后续编辑。

验收后用一句话说明结果，例如「已把 2 米宽的木质柜台摆在皇宫大厅中央。」仅在用户明确要求时提供工具回执里的 ID、精确坐标、修订号或原始状态字段。

## 修正和迭代

- `FORMA_MODEL_FAILED` 会返回建模诊断。先定位出错语句和部件，再修正语法或几何后提交完整脚本。遇到布尔运算失败，检查切削体是否穿透，待合并实体是否充分相交。GLB 超出大小上限时，减少曲面分段和重复细节。
- 官方 npm 下载失败时，说明首次使用需要连接 `registry.npmjs.org`。网络恢复后可重试同一建模请求。
- `REVISION_CONFLICT` 时重新查看场景和相关对象，确认应摆放的位置与当前版本，再继续未完成的步骤。
- 已有实例的摆位、旋转和缩放用 `edit_camera_studio_stage` 的 `transformModel`。同一模型的其他实例用 `placeModel` 和已有 `assetId`。调整几何需要提交完整的新脚本，每次成功的建模调用都会摆放一个实例。
