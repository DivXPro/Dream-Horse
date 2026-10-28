# Agent 生图模式（智能参考）设计

日期:2026-10-28
状态:已确认(设计评审通过,待实现)

## 背景与目标

系统中的生图有两类模式:

1. **机械模式(现状)**:用户提示词(+ 服务端按入口规则拼接材料)直接提交生图 job。
   `ImageGenService` 支持参考图(`image_to_image` + `referenceAssetIds` + `brief`
   参考标签),但参考收集是写死规则(如 `generate_storyboard_image` 只收场地 +
   出场角色,**不含道具**)。

2. **Agent 模式(本设计)**:提交前由 Agent 理解用户提示词,在系统中检索相关实体
   (角色/场地/道具)并把它们的绑定图作为参考图附加到生图请求。解决的核心场景:
   "某角色在场景里拿着某道具"——机械模式永远想不到去把道具设定图作为参考。

需求决策(已与需求方确认):

- 入口:现有全部生图入口(`ImageGenDialog` 及其复用方:角色形象/定妆、场地堪景、
  道具设定、分镜镜头等),**默认直接走 Agent 模式**;不做模式切换 UI。
- 机械模式代码路径保留不动,为将来的"高级模式"(用户自己选参考图、调参数)留位。
- 参考图来源**严格限定为实体绑定图**(角色形象/定妆、场地堪景、道具设定),
  不开放历史资产检索。
- 全自动:Agent 规划完成直接提交 job,不展示规划结果给用户确认。
- 提示词不让 Agent 自由改写;各入口已有的服务端拼接规则(如定妆照自动携带形象/
  服化道描述)在 Agent 模式下原样执行。Agent 的提示词增强能力留待将来通过
  Agent SKILL 机制扩展。

## 方案选型

候选方案:

- **A. 规划型一次性 Agent + 确定性提交工具(选中)**:服务端起 headless run-once
  Agent 轮次,只给只读检索工具 + 一个参数受限的 `submit_image_job` 工具。
- B. 纯服务端规则匹配(不用 LLM):零成本但无语义理解,"那把祖传的刀"匹配不到
  实体"菜刀",不解决核心场景。
- C. 复用会话式 Agent + 改造现有 `generate_*` 工具:Agent 不可控(可改 prompt、
  可调任意工具),且每个入口工具都要改。

A 同时满足"Agent 语义检索"与"写路径可控收口"。

## 架构与数据流

新增服务端模块 `imagegen/agent-planner.ts`(规划器),复用 `agent/llm` 的
provider 配置与 `ai` SDK,**不落会话、不落消息表**,纯 run-once:

```
ImageGenDialog(Agent 模式,默认)
  → POST /api/workspaces/:id/image-gen/agent-jobs
      { prompt, targetAssetType, binding?, refId?, size, provider?, model? }
      # targetAssetType 即入口标识,服务端按它选择拼接规则,无需单独 entry 字段
  → AgentImagePlanner.plan(req)
      1. 构造一次性 system prompt(精简规划人格,非 PI 创作人格)
      2. generateText({ tools: 受限工具集, stopWhen: stepCountIs(4) })
         - list_characters / list_locations / list_props  (复用现有只读实体工具)
         - submit_image_job                                (新工具,见下)
      3. Agent 必须调用一次 submit_image_job;规划期间不允许其他写工具
  → ImageGenService.createJob(...)  → jobId
  ← { job }  (与机械模式同一返回形状,Web 无需新渲染逻辑)
```

关键决策:

- **规划器不复用 PI 会话**。PI 的 system prompt 是"创作助理"人格,会闲聊、会
  主动做额外动作;规划任务要的是短平快的一次工具调用。单独精简 system prompt,
  行为可控、token 省。
- **入口参数服务端注入**:`targetAssetType / binding / refId / size / provider /
  model` 由路由从请求体传给规划器,`submit_image_job` 工具只暴露实体 id 选择,
  Agent 无法改绑定关系与 prompt。
- 找不到任何相关实体是合法结果——`submit_image_job` 允许空 id 列表,退化为纯
  `text_to_image`。

## `submit_image_job` 工具与参考收集规则

工具签名(Agent 可调用的全部自由度):

```
submit_image_job({
  characterIds?: string[],   // 提示词中提到的角色(取其形象图+定妆照)
  locationIds?: string[],    // 提示词中提到的场地(取堪景图)
  propIds?: string[],        // 提示词中提到的道具(取设定图)
  note?: string              // ≤200字,Agent 对选择的简要说明,存进 job brief
})
```

服务端注入、Agent 不可见的参数:`prompt`、`targetAssetType`、`binding`、`refId`、
`size`、`provider`、`model`——与机械模式同入口取值一致。

参考收集(工具内确定性逻辑,与机械模式共用优先级约定):

1. **入口锚定参考**(机械模式本来就有的,先放):如定妆照入口 = 该角色形象图;
   分镜入口 = 场景绑定场地 + mentions 角色。Agent 模式保留这些,Agent 检索是
   **增量补充**。
2. **Agent 选中实体**:角色 → 形象图 + 定妆照;场地 → 堪景图;道具 → 设定图。
3. 合并去重(同一 assetId 只出现一次),按 provider `maxReferences` 截断,
   优先级:**入口锚定 > 角色 > 场地 > 道具**;`brief.references` 标签同步截断
   保持同序——与 `generate_storyboard_image` 现有约定一致。

多参考图识别:靠提示词参考标签与图片数组顺序一一对应(现有 `composeImageBrief`
机制):提示词中出现 `参考图1:场地「旧货码头」堪景图` 等行,provider 按数组顺序
接收参考图,模型把"第几张图"与"参考图N"对上号。`brief.references` 与
`referenceAssetIds` 严格同序截断。参考图越多对齐越差(经验值 3~5 张以内效果稳),
截断优先级因此重要:超限时被截掉的是道具图,锚定图与角色图优先保住。

拼接规则不动:机械模式各入口已有的 prompt 拼接(定妆照带形象/服化道描述、
avatar 的构图尾巴等)在 Agent 模式下原样执行,规划器只影响参考图集合。

校验:工具内校验所有 id 属于本 workspace 且实体存在,无效 id 报错让 Agent 重试
(实体列表就是工具给出的,正常不会错);截断到 0 张参考图时 mode 为 `text_to_image`。

## Web 侧

- **不做模式切换 UI**:`ImageGenDialog` 及各生图入口默认直接走 Agent 模式;
  机械模式代码路径保留(为将来高级模式留位)。
- `ImageGenDialog` 的 `onSubmit` 签名不变;各入口把原来"直接 POST
  /image-gen/jobs"换成 `createAgentJob()`(`apps/web/src/imagegen/api.ts` 新增),
  请求体带本入口原有的 `targetAssetType / binding / refId / size`——
  `targetAssetType` 同时充当入口标识,服务端按它识别拼接规则。
- 提交期间弹窗保持打开 + loading,失败错误显示在弹窗内(与机械模式现有错误
  展示一致),成功后关闭。
- 返回的 job 进现有 `useImageGenJobs` 轮询管线,进度/回填渲染零改动。
- provider 不支持参考图时的降级在服务端处理(见下节),UI 层不加禁用态。

## 错误处理与降级

分级处理,原则是"能出图就先出图":

| 场景 | 行为 |
|---|---|
| Agent 规划失败(LLM 报错/超时/未调用 submit_image_job) | **降级为机械模式**:原 prompt 原参数直接 `createJob`;服务端日志记录降级原因 |
| Agent 选无效实体 id | 工具内报错给 Agent,Agent 修正重试;重试仍失败 → 降级机械模式 |
| Provider 不支持 image_to_image / maxReferences = 0 | 规划阶段短路:跳过 Agent 直接机械模式提交,省一次 LLM 调用 |
| Agent 没找到任何相关实体 | 合法路径:空 id 列表按 `text_to_image` 提交 |
| 规划超时 | 上限 60s(宽于 provider 默认 LLM 超时),超时等同规划失败降级 |

降级优于打断的理由:全自动模式下用户看不到规划过程,降级让用户无感拿到图,
最坏代价是"这张图少了参考";失败后让用户重试的代价是再点一次,结果一样。

审计:降级时把原因写进 job `brief`(如 `(规划降级:LLM 超时,未附加参考图)`),
持久化在 `requestJson`,事后可查。

## 测试计划

Server 侧 vitest 单测为主(项目约定 `npx vitest run <file>`):

**`imagegen/agent-planner.test.ts`**(新,核心;mock LLM provider):
- 提示词提到角色/场地/道具名 → `submit_image_job` 收到对应 id 列表。
- 空结果/无关提示词 → 空 id 列表,mode 为 `text_to_image`。
- LLM 抛错/超时/未调用工具 → 降级机械模式提交,job 状态正常。
- provider 不支持参考图 → 跳过规划直接提交。
- 参考图超 `maxReferences` → 按优先级截断,`brief.references` 同序。
- 入口锚定参考(定妆照的 avatar)与 Agent 选中实体合并去重。
- 无效实体 id → Agent 收到工具报错并可重试成功。

**路由测试**(参照项目现有 routes 测试惯例):`POST /image-gen/agent-jobs`
请求体校验(prompt 必填、`targetAssetType` 为合法资产类型),错误包格式与机械
模式一致。

**Web 侧**:`imagegen/api.ts` 的 `createAgentJob` 按项目 api 层测试惯例补测;
`ImageGenDialog` 无 UI 变化不新增测试;入口换调用的各 View 若已有测试
(如 `ProductionView.test.tsx`),更新其 mock 的 api 调用断言。

**手动验收**:角色定妆/场地/道具/分镜四个入口各跑一次 Agent 模式,验证道具
参考图确实被附加(查 job `requestJson.referenceAssetIds`)。

## 与 AGENTS.md 约定的关系

- 写操作收口:`submit_image_job` 是服务端工具,最终写仍走
  `ImageGenService.createJob`(业务路由层),Agent 不直写库。
- DB/schema:不新增表、不新增列——规划是瞬态过程,审计信息写入已有 job
  `requestJson`,无 drizzle 可移植性问题。
- 环境差异:规划所用 LLM provider 复用现有 agent LLM 环境变量配置,无单机/SaaS
  分支。
