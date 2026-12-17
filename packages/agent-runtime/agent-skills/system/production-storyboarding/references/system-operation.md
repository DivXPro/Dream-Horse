# 制片镜头系统操作规范

- 用 `get_production_rolls_by_scene` 确认目标 `rollId`、卷内顺序和预算。创建时用 `create_production_shots` 向目标卷批量提交 `description` 和 `durationMs`。景别、机位、焦段、运镜及声音写在 `description` 内。从剧本分镜生成制片镜头时，必须继承来源镜头的 `framing`、`angle`、`movement`、`lens`，并把 `movement` 展开为可执行的起幅、路径、速度和落幅。同一场景的座次、地标与朝向以剧本分镜的基准全景为准。反打只交换画面左右和景别，不改变席位顺序与人物相对桌子的位置。每条 `description` 写清机位朝向、地标、入画人物及可见范围。每段时长为 1–15 秒的整秒（毫秒数为 1000 的整数倍），总时长须在目标卷预算内。
- 一镜到底使用一个制片镜头，把起幅、中间状态和落幅写成一段连续的 `description`。`referenceFrameNodeIds` 按同样的顺序记录卷内外部图片节点的连线。每张图只对应一个时间点，且必须是单帧满画幅。宫格、分屏或拼贴不能作为参考帧。当前 Agent 工具每个目标镜头只写起幅，无整组连线的写入参数。为新镜头选择干净的起幅单帧，缺图时先取得对应画面。导入同一镜头的参考图时只选起幅，避免批量导入把后续帧各自变成制片镜头。
- 目标镜头已有镜头图或画面参考时，`description` 重点写动作与表情的变化、对白原句和说话语气。静态外观沿用参考图。重要角色写清动作幅度、速度、收势和可观察的表情变化。次要人物只写推动画面的一两个动作。
- 卷内仅有初始空镜时，首个新镜头原位填入，预算只计填入后的时长。卷内已有实质镜头时按剩余预算追加。可以用 `delete_production_shot` 清理确认没有文本、角色提及、来源或图片的遗留空镜，传入 `rollId` 和 `shotId`。有内容的镜头仅按用户要求删除。
- **在卷内已有镜头之间插镜**。在剩余预算内用 `create_production_shots` 新建一张独立制片镜头，禁止为腾位置改写、串改或删除旧卡——旧卡文本与已生成图片一一对应，改文本会造成图文错位。新建后用 `move_production_shot` 把新卡移到同卷目标镜的 `before` 或 `after`，再用 `get_production_rolls_by_scene` 重新核对卷内顺序。`moved: false` 表示已在目标位置。原有镜头的 ID、相对顺序、文本和图片绑定必须保持不变。
- 修改既有 `pshot_` 镜头的文字用 `update_production_shot`，传入 `shotId` 和完整的新 `description`。调整卷内顺序用 `move_production_shot`，传 `shotId`、同卷 `targetShotId` 和 `before` 或 `after`，可选 `rollId` 校验归属。两个工具都保留图像、时长和未传字段。剧本分镜卡只作为视觉参考，创建制片镜头时无需同步改写。
- **替换既有起幅图必须先确认。** `import_production_sketches` 导入剧本草图，`update_production_shot` 接收 `imageAssetId` 作为已有图片资产的输入。两者新建外部图片节点来连接起幅，并保留该镜头已连接的后续帧和原共享节点。重新生图用 `generate_storyboard_image` 并传入 `pshot_` ID。目标已有图片或画布连线时，工具返回 `confirmation_required` 和 `imageRevision`。说明目标镜头和拟替换的内容，等待用户明确同意后，用相同参数重试并传入 `confirmedImageRevision`。图片在确认前变化时，按新的回执再次询问。
- 为制片分镜生图时，用 `attachmentReferences` 引用聊天里的图片。如果上一镜能提供连续性参考，用分镜查询回执中的 `openingImageAssetId`。上一镜或素材库的图片 ID 都传入 `assetReferences`，并说明每张图的参考用途。
- 用 `get_production_rolls_by_scene` 查看 `stageStills`、已绑定的 `stageReferenceAssetId`、成图 `renderedImageAssetId` 和当前起幅 `openingImageAssetId`。用 `read_asset_image` 查看图片。用 `update_production_shot` 传 `stageReferenceAssetId` 绑定 3D 单帧截图，传 `null` 解除绑定。用 `openingImageSource` 在 `stage`（截图）与 `rendered`（成图）之间选择拍摄起幅。
- 生图自动使用已绑定的 3D 截图作为构图基准。机位、取景、比例、走位、姿态和遮挡沿用截图。生图提示词写人偶对应的角色、表情、动作细节、服化道、材质和光线。只有明确要求改变布局时才描述相对截图的变化。制片镜头文字仍写清视频拍摄需要的变化、对白和时长。
- 用清晰的画面切点分配连续对白。J-cut 写明下一镜的声音何时先入，L-cut 标明上一镜的声音在本镜延续至何处。保留实际覆盖的台词片段和说话人，避免跨镜重复播放同一段。按需说明背景音、音效、音乐或留白。
