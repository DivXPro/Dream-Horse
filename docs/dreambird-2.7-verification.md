# DreamBird 2.7.0 接入验收

DreamLoom 基线为 main 的 `10433b0`。对照 DreamBird [v2.7.0](https://github.com/DivXPro/DreamBird/tree/v2.7.0)（`ef04aab`）与 npm 发布包。安装和复测命令见[集成说明](dreambird-integration.md)，使用示例见[高级建模](../packages/agent-runtime/agent-skills/system/camera-studio-production/references/modeling-27.md)。

## 依赖与资源

- 直接依赖 workbench、core、r3f 和间接依赖 dataverse、react 均为 2.7.0。独立版本的 threeik 保持 0.4.0。pnpm 10.0.0 冻结安装通过，验证相同的 Core、Dataverse、React 与 Three.js 解析路径。
- 保留姿势会话清理和接管时 IK 收尾补丁。新增的租约补丁解决接管时合法编辑被前台只读状态拦截的问题。无租约、用户交互、租约取消以及求值期间授权改变均不能借用该通道写入。
- Web 生产版和桌面端构建通过。桌面本地 HTTP 服务用令牌读取 Worker、WASM 和正确的 MIME 类型，生产 Worker 在 Node 消息适配器中生成了 12 个三角面的盒体。Rust ABI 与 Worker 协议均为 24。生产 WASM 与 npm 文件的 SHA-256 均为 `667bb48bb29984ea92cf56cbd32d3c90fd5e4011bb92423d2e6e38f2612fafca`。

## 自动化测试

首轮与独立交叉审查分开执行，不累计重叠项。Script Core、Server 和桌面端全套数字为首轮记录。复审另跑 Script Core 摄影棚协议 33 项并重建 ESM 和 DTS。

| 范围 | 已通过 | 验证内容 |
| --- | ---: | --- |
| Script Core | 434 | 命令、参数边界、回执、过期输入与兼容性 |
| Agent Runtime 摄影棚 | 32 | 工具发现、校验、执行与诊断 |
| Agent Service | 30 | HTTP、双签名、会话、角色、工具隔离及真实 Chromium 宿主 |
| Server | 77 | 摄影棚委托、导出、Skill、MCP 凭证与 OAuth |
| Web 摄影棚及 Workbench | 176 | 旧模型、人物 IK、动画重定向、路径、机位、Pipe、权限和资源 |
| 桌面端 | 67 | IPC、进程退出、协议、打包配置、生产资源 |

真实 2.5.1 合并文档测试覆盖读取、变换保护、平移、恢复、修改尺寸、编码和重开。SDK 集成测试用真实内核及控制器验证材质、UV、顶点色、稳定引用重选、多段倒角、三种挤出、桥接、栅格、重复布尔、自交、单孔修复及批量失败取消。编辑器外围和调度使用测试替身。多对象批处理的原子性只覆盖单次 applyMulti 或 meshEdit，不能推断整段多步 Pipe 会回滚。

## 浏览器

Chromium 156 使用 SwiftShader 和隔离数据库。开发版通过旧 Manny、Quinn 场景保存重开和新增建模用例。生产版两项均通过，断言超时设为 25 秒。原编辑器用例覆盖模型导入、材质、关键帧、播放暂停、持久化和测试库导入导出。建模用例模拟 Agent 消息传输，实际使用 Workbench、Worker、WASM、编辑租约与场景存储。验证批量失败后两个对象完整不变、正常批量写入、两层合并和恢复、单层撤销重做、重开哈希和拓扑一致及穿透切割。

## 部署边界

MCP 需绑定当前会话的受信编辑执行器，并通过签名、成员角色与写权限校验。未绑定时隐藏摄影棚工具。未进行 macOS 或 Windows 安装包、签名、发布或多人协作验证。

## Electron

Linux 下使用 Electron 38.8.6、Xvfb、隔离的测试数据库和脚本化模型响应。通过前台接管并创建网格与实体、男性角色局部与全身 IK、后台创建和穿透切割三项用例。关闭前台场景后继续在后台处理，重开后核对两个刀切修改器、placementId 和 inputHash。

本次云环境仅在测试进程中设置 `DISABLE_SYSTEM_FONTS_LOAD=1`、`ELECTRON_DISABLE_SANDBOX=1`。未改变产品默认安全或字体设置。复审在后台加上与前台一致的只读锁。前台接管建模、后台双刀切割重开和男女角色在前后台的局部及全身 IK 共六项通过。

## 独立交叉审查

- **租约**。验证同一项目并发被拒、取消后未退出的命令不能被覆盖、回合结束和编辑器卸载会撤销在途命令。排队的旧命令不会重新申请租约。Worker 返回后仍按命令租约身份校验提交。
- **无头执行**。通过真实 MCP HTTP、系统 Server、独立 Agent Service、无头 Chromium 和生产版 Web 验证。使用隔离数据库、签名凭证和真实存储路由。验证不同会话、只读令牌和不同场景被拒绝，创建实体、切割、旧哈希拒绝、关闭浏览器后重开、旧挂载版本拒绝和新版本写入。两次创建成功后第三步 meshEdit 失败，重开后确认之前创建的对象仍在。Chromium 测试关闭了浏览器沙箱，生产入口强制开启。未使用外部 SaaS 的身份凭证进行登录测试。
- **超时**。首轮高负载时遇到 SDK 固定 5 秒几何超时。复审将几何与拓扑 Worker 冷启动预算统一为 30 秒，复用为 15 秒。生产 Worker 在 Node 线程消息桥上分别注入 6 秒和 11 秒启动延迟，均正常完成。卡住的热 Worker 超时后全部 64 项请求被拒绝，重建后另发的 64 项均完成，冷启动卡死也按限时退出。该测试在并发构建下通过，不能推断任意持续负载下的延迟。
- **部署**。独立服务的绑定文件、浏览器依赖、超时和专项测试命令见[集成说明](dreambird-integration.md)。无配置时继续隐藏 MCP 摄影棚工具。每个服务实例只绑定一个会话和场景。
