# DreamBird 多人协作 P2 · DreamLoom 同场景辅助编辑

本篇是 DreamBird 仓库 `docs/plans/P0-collaboration.md` 中 P2 的宿主实施提案，基于 DreamLoom 10fa4858。下文 V1 表示本地协作首版，范围为一个已打开的前台场景、一位操作者和一个 Agent。复用 P1 的参与者、独立会话和统一事务入口。目标是让用户在 Agent 观察、推理期间继续工作，并能安全撤销 Agent 对一个静态模型的位置修改。

P0 已通过 [Loro 对照实验](../packages/script-core/test/scene-collaboration-p0.test.ts) 和[保存路由实验](../apps/server/test/stage-routes.test.ts)验证并发边界。P2 共用本地线性历史。进入 P3 后远程更新会形成撤销边界，旧操作不得携带最新版本直接提交逆操作。服务端按原回执版本拒绝过期写入，客户端还需实现相应检查。

## P0 结论在宿主侧的落实

DreamLoom 负责裁决联网场景提交。Saaz 保留本地事务和预览，Loro 继续管理剧本文档。两个客户端的数据一致仍可能留下失效引用，因此每类操作开放前都要校验目标和依赖。P2 只开放静态物体移动，删除和修改引用留待依赖校验通过后再开放。

| 场景 | 宿主验收要求 |
| --- | --- |
| 用户在 Agent 推理期间修改场景 | 不持有整轮写保护。原观察失效后拒绝写入，要求重新观察 |
| A 的修改已保存，B 随后移动同一物体 | A 重试原提交可以拿回原回执，但不能回退本地版本。以原版本撤销应返回 412，保留 B 的修改 |
| 本地事务已提交，保存尚未确认 | 仅在宿主持久化成功后向用户和 Agent 报告已保存。Saaz 队列清空、预览更新和 WebSocket 通知均不能单独作为成功依据 |
| 断网、超时或取消时无法确认结果 | 保留草稿和原提交信息。恢复后先核对回执，必要时用相同请求幂等重试，再获取最新版本。禁止强制重载或替换版本重放 |

以上为后续验收要求。保存路由实验验证了原回执重放和过期逆请求被拒绝。真实客户端自动撤销保护、断线恢复和多人租约尚待实现。

## 可核查的依据

| 参考 | 实际机制 | 取舍 |
| --- | --- | --- |
| [Unreal Multi-User Editing Overview](https://dev.epicgames.com/documentation/en-us/unreal-engine/multi-user-editing-overview-for-unreal-engine) | 拖动期间操作者独占 Actor，其他人对同一 Actor 的修改会被回退。关卡变更可按事务实时传播，部分资产在保存时同步。 | 借鉴交互期间优先保护操作者。V1 在任何交互忙碌时拒绝 Agent 写入，放弃对象并发和实时广播。 |
| [Three.js Editor SetPositionCommand](https://github.com/mrdoob/three.js/blob/r180/editor/js/commands/SetPositionCommand.js) 与 [History](https://github.com/mrdoob/three.js/blob/r180/editor/js/History.js) | 记录对象 UUID 和新旧位置，执行和撤销时更新矩阵并通知界面。History 会合并短时间内同类命令。 | 复用 Workbench 事务。验证人和 Agent 连续移动同一物体仍有两个独立撤销步骤。源码仅作本地编辑参考。 |
| [RFC 9110 §13.1.1](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.1) | If-Match 用强比较检查目标资源版本，防止并发写覆盖。 | 继续使用宿主已有条件保存。版本过期时停止，不自动替换版本重放。 |

这些依据分别覆盖交互保护、撤销和持久化。组合后的流程需要在本项目独立验证。

## Blender 插件的实现与边界

- Ubisoft Mixer 的 [BpyDataProxy.update](https://github.com/ubisoft/mixer/blob/master/mixer/blender_data/bpy_data_proxy.py#L412-L490) 把数据块变化整理成创建、删除、重命名和更新。[Room](https://github.com/ubisoft/mixer/blob/master/mixer/broadcaster/apps/server.py#L268-L395) 保存命令序列，新成员先清空内容再追赶房间进度。V1 保留一个可写实例，不复制房间日志，也不允许重新连接时清空本地未保存内容。
- Mixer 的[协作说明](https://github.com/ubisoft/mixer/blob/master/docs/collaborate/work-together.rst) 将编辑、绘制期间的对象更新推迟到模式切换，3D 游标和当前帧保持本地。V1 在网格编辑、绘制或姿势模式中拒绝 Agent 移动请求，即使此时鼠标已松开。退出模式后不执行积压的旧命令，要求重新观察。测试覆盖进入模式、松开鼠标、请求写入、退出模式和重新观察的全过程。
- Multi-User 的[功能说明](https://multi-user.readthedocs.io/en/latest/about/features.html)描述按数据块复制和管理权限，[界面说明](https://multi-user.readthedocs.io/en/latest/ui/index.html)允许叠加显示他人的视角与选区。V1 只验证 Agent 观察不会切换用户视口、选区和当前帧。显示协作者位置和数据块所有权留待真实多客户端需求出现后评估。

[Mixer 已归档](https://github.com/ubisoft/mixer#disclaimer)，两个项目的文档均警告场景损坏风险。这里仅借鉴交互边界，不引入插件代码或依赖。

## 从现状出发

- [接管逻辑](../apps/web/src/stage/cameraAgentTakeover.ts) 按 turnId 保留视图和 pending 操作，首次进入后设置只读，release 等待操作结束再解除。不能直接删掉 setReadOnly。保留每轮的观察上下文，将它与单次写保护分开。
- [浏览器入口](../apps/web/src/stage/browserCameraAgent.ts)、[桌面入口](../apps/web/src/views/DesktopStageEditor.tsx) 共享接管逻辑。[后台编辑器](../apps/web/src/stage/backgroundStageEditor.ts) 继续走旧路径。禁止新模式自行切场景或从前台失败后切到后台重试。
- [命令处理](../apps/web/src/stage/cameraAgent.ts) 中有查询会临时移动播放头。只允许从已提交快照完成的读取进入并行路径。禁止按命令名中的 get、preview 推断安全性。
- [编辑入口](../apps/web/src/stage/cameraStageAgent.ts) 已有 context.inspect、expectedRevision 和 transformModel。[保存路由](../apps/server/src/routes/stage.ts) 已有 If-Match、幂等回执和数据库条件更新。保留 Saaz、场景格式和服务端写入路径，不引入第二份可写场景。

## 一次完整操作

1. 用户打开场景。显式启用试验模式。限定同一剧目、场景、会话、前台编辑器实例。关闭、重载、换场景或权限失效后拒绝旧请求。保持现有身份、权限和工具校验。
2. Agent 观察。宿主从同一已提交状态取得模型列表、位置和隔离渲染输入，绑定编辑器实例、Workbench revision 和宿主已保存 ETag。两种版本独立记录。先验证快照与版本一致，保存未完成或读取期间状态变化时不签发可写凭据。预览使用副本，不借用主视口或播放头。只返回短引用，详细基线留在宿主。
3. Agent 推理期间不持有写保护。用户可继续工作。若用户修改任何持久化内容，即使是另一盏灯，旧观察也失效。仅旋转观察视口不应使其失效。
4. 首版只允许按稳定 ID 对一个无动画、无约束、无父级驱动的静态模型设置有限数值的绝对位置。无法可靠判定时拒绝。禁止自由 Pipe、删除、建模、骨骼及批量写入进入新路径。旧模式仍可显式选用，不能静默降级到整轮接管。
5. 提交时先检查用户是否正拖动、输入、播放、操作临时事务或保存。忙则立即返回，不能取消用户操作。通过同一编辑器的互斥入口取得短时写保护，再复查上下文、实例、版本和目标。必须验证取得保护本身不会终止已有手势。若无法保证，停在只读阶段。
6. 通过现有 objects.update 和 expectedRevision 执行单次事务，产生一个撤销步骤。只在本地提交期间阻止新手势，待提交内容已交给有序保存队列后释放保护。若现有队列不能隔离后续编辑，先禁用写试验。所有退出路径清理保护，取消后仍在执行的写操作必须先结束。
7. 保存沿用原始 If-Match 和同一次保存的 Idempotency-Key。收到回执后才报告已保存。超时仅重试完全相同的保存请求，禁止重新执行编辑命令。提交后取消或失败需区分本地已改、保存未知和已保存。出现 412 保留本地修改，停止后续 Agent 写入，提示冲突，禁止自动重载或用旧快照覆盖。未解决前不能宣称成功。
8. 共用现有线性撤销历史。用户在 Agent 后又做了修改时，先撤销用户的最后一步。没有独立作者撤销、整轮回滚或离线自动合并。

## P2 内部交付与停止条件

| 阶段 | 交付物 | 必须通过的验收 |
| --- | --- | --- |
| 0 基线 | 为当前接管、保存和撤销补特征测试 | 复现整轮只读，验证 setReadOnly 对进行中手势的影响，查明本地版本与保存回执的对应关系 |
| 1 只读 | 模型查询和隔离多视角预览 | 人拖动物体时允许返回上次已提交快照或明确忙碌。模拟 30 秒推理，人工可持续编辑，选区、视角、时间轴和撤销栈不被观察改变 |
| 2 单次移动 | 开关下开放一个写操作 | 同一基线两次请求最多成功一次。移动前后紧邻人工操作，撤销重做互不合并。用户输入、拖动、切场景、旧版本均不产生额外修改 |
| 3 故障验收 | Web 和 Electron 前台分别验收 | 第二标签抢先保存、丢回执、取消、权限撤销、关闭窗口、重连均不得静默覆盖或重复执行。重开场景核对已保存位置。旧模式回归通过 |

每阶段可独立关闭。阶段 1 可单独交付。阶段 2 的写入只有通过阶段 3 后才考虑默认开放。测试使用可控的异步暂停点复现竞态，记录操作 ID、版本、保护起止和保存结果，不记录完整场景。首版不以新增协作服务、更换存储、无头执行、多人在线或离线合并为前置任务。
