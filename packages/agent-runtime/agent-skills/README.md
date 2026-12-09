# DreamLoom 内置 Agent Skills

目录沿用 Agent Skills 约定。每个 Skill 使用独立文件夹，入口为带 YAML 元数据的 `SKILL.md`，较长的内容放在同一包的 `references/`。会话提示词列出按需技能的 ID、版本和描述，Agent 根据任务读取正文。 [Agent Skills 规范](https://agentskills.io/specification) · [Claude Code Skills](https://code.claude.com/docs/en/skills)

```text
agent-skills/
├── system/
│   ├── system-operation/
│   ├── screenplay-operations/
│   ├── storyboarding/
│   └── ...
└── creative/
    ├── screenwriting/
    ├── storyboard-craft/
    ├── production-shot-craft/
    ├── character-design/
    ├── interactive-story-design/
    ├── prop-selection/
    ├── video-prompt-writing/
    └── post-production-sound/
```

- `system/` 维护工具、字段、视图、写入约束和供应商接口。运行时从这里加载两份常驻操作指南，专项操作按任务读取。
- `creative/` 维护可复用的写作和拍摄方法，例如叙事节拍、对白、轴线、灯光和表演。目录可以单独阅读，正文以剧本、镜头和创作交付物为对象。
- 如果一个工作流同时需要两者，在系统 Skill 中写明要加载的创作 Skill ID。比如操作场次分镜用 `storyboarding`，设计镜头用 `storyboard-craft`。自动分镜直接加载系统操作说明，桌面可编辑的创作内容通过技能工具按需读取。
- `name` 与文件夹同名，ID 在整个内置目录中唯一。参考链接使用包内相对路径。英文作者稿随包保留，常驻指南优先读取对应语言的版本，现有按需工具读取 `SKILL.md` 和其中声明的参考。

已有操作 Skill 的 ID 沿用。分镜理论、运镜、光线和连续性参考迁至 `storyboard-craft`，表演与估时迁至 `production-shot-craft`，角色十维度参考迁至 `character-design`，互动分支与路径连续性迁至 `interactive-story-design`，道具判定迁至 `prop-selection`。读取这些参考时使用各自的新 Skill ID。

## 发布和更新

1. 在 Git 中维护内置包。修改入口、参考或译文时，同时更新该包的 `metadata.version`，并让同包的各语言入口保持一致。文字勘误升补丁版本，新增或拆出创作方法升次版本。若必须改动已有 ID、参考路径或系统调用约定，在发布说明中列出迁移路径，并同步更新加载点和测试。
2. 桌面端把 `system/` 打包到安装资源的 `agent/skills/system/`，把 `creative/` 打包到 `agent/creative-skill-templates/`。启动时同步模板到 `~/.horse/skills/<skill-id>/`。内嵌 Agent 和 Agent 子进程共用这份可编辑的目录。服务端随对应 Agent 运行时版本部署仓库里的两类 Skill。
3. 每个创作副本记录上次发放的内容摘要。升级或回滚后首次启动时，缺少的副本从当前模板补齐，摘要一致的副本替换为当前版本，用户改过的整包保留。删除本地副本并重启即可恢复该应用版本的模板。

运行时从安装包读取 Skill 名录和系统操作，从用户目录读取已有创作 Skill 的正文与参考。保留原有文件夹名和 `SKILL.md` 的元数据格式。公共 `.agents/skills/` 在自动扫描范围之外。
