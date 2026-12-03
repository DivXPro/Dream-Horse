# 制片分镜系统操作规范

- 用 `get_production_rolls_by_scene` 确认目标 `rollId`、卷内顺序和预算。创建时用 `create_production_shots` 向目标卷批量提交 `description` 和 `durationMs`。景别、机位、焦段、运镜及声音写在 `description` 内。从剧本分镜生成制片镜头时，必须继承来源镜头的 `framing`、`angle`、`movement`、`lens`，并把 `movement` 展开为可执行的起幅、路径、速度和落幅；不得只继承画面而漏掉运镜配置。每段时长为 1000–15000 毫秒，总时长须在目标卷预算内。
- 卷内仅有初始空镜时，首个新镜头原位填入，预算只计填入后的时长。卷内已有实质镜头时按剩余预算追加。可以用 `delete_production_shot` 清理确认没有文本、角色提及、来源或图片的遗留空镜，传入 `rollId` 和 `shotId`。有内容的镜头仅按用户要求删除。
- 修改既有 `pshot_` 镜头的文字用 `update_production_shot`，传入 `shotId` 和完整的新 `description`。`rollId` 可选，省略时按镜头归属定位。更新保留图像、时长和顺序。剧本分镜卡只作为视觉参考，创建制片分镜时无需同步改写。
- 用清晰的画面切点分配连续对白。J-cut 写明下一镜的声音何时先入，L-cut 标明上一镜的声音在本镜延续至何处。保留实际覆盖的台词片段和说话人，避免跨镜重复播放同一段。按需说明背景音、音效、音乐或留白。
