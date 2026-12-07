# 模型库与导入

## 搜索和识别模型

模型选择器可按目录浏览，也可用本地化短名、原文件名或以空格替代下划线的写法搜索。例如日语界面的「椅子 21」对应 `MangaKa Props - M_Fu_R_Chair_21`。

Agent 调用 `list_camera_studio_resources` 时，使用 `kind: "model"`，按资源原名的一部分或资源 ID 查询。需要匹配骨架时传入 `rig`，分页沿 `nextOffset` 继续。

## 在选择器导入模型

1. 在模型选择器中选择 GLB、glTF 或 FBX，再点击「导入模型」。如果 `.gltf` 引用外部 `.bin` 或贴图文件，把这些依赖一并选中。
2. 导入后在「导入模型」目录按原名查找。Agent 可查询资产 ID 并放置模型，再从场景查看结果确认对象的 `mounted` 为 `true`。

## 准备自制模型

制作独立道具时用米作单位，Y 轴向上，+Z 为前方。底面落在 `y = 0`，原点取占地中心，便于放置和旋转。

风格化低模可参考 300–3,000 个三角面，中等细节可参考 3,000–30,000 个。用少量颜色和清晰轮廓区分部件，刻面使用平面着色，连续曲面使用平滑着色。

高精度雕刻、PBR 贴图、UV、蒙皮或形变目标在建模工具里制作后优先导出 GLB。`assets.saveModel` 和 `build-model.mjs` 属于上游 Theatre 的 HTTP 工具链。DreamLoom 通过模型选择器接收外部自制资产。

## 用 Forma 制作原创静态模型

桌面端已提供 `create_camera_studio_forma_model` 时，用 `load_agent_skill` 读取 `forma`。该 Skill 提供脚本语法、入库与摆放参数、失败诊断和场景验收流程。再次摆放同一模型时，用已有 `assetId` 调用 `edit_camera_studio_stage` 的 `placeModel`，同时传入该实例的场景名称 `name`。
