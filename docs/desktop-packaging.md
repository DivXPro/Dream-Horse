# DreamHorse 桌面端打包与发布

本文档覆盖桌面版(Electron)的 CI 构建、签名/notarization、发布流程与故障排查。
实现细节见 Task 1–8(`.superpowers/sdd/2026-11-07-desktop-release/`)。
发布前门禁、发布/回滚 runbook、首版已知限制与用户数据备份见
[desktop-release-checklist.md](desktop-release-checklist.md)。

## CI 工作流

`.github/workflows/desktop-release.yml`,三目标**原生**矩阵:

| Job | Runner | 产物 |
|---|---|---|
| `mac-arm64` | `macos-15` | `DreamHorse-<version>-mac-arm64.dmg` / `.zip` |
| `mac-x64` | `macos-15-intel` | `DreamHorse-<version>-mac-x64.dmg` / `.zip` |
| `win-x64` | `windows-latest` | `DreamHorse-<version>-win-x64.exe`(NSIS) |

触发方式:

- **push tag `v*`** — 源码仓库设置变量 `DREAMHORSE_HOSTED_RELEASE=true` 后启用正式构建。构建全部成功后，使用 `DREAMHORSE_RELEASE_TOKEN` 将产物发布到公开的 `DivXPro/Dream-Horse`。凭证只需对发布仓库有 Contents 写权限。
- **workflow_dispatch** — 手动构建;`signed=true` 时按同上规则签名。
- **pull_request** — 仅未签名构建 + 全量测试(`pnpm test`)+ packaged E2E;**不读取任何签名 secrets**,无 secrets 也必须全绿。

每个 job 的步骤:`checkout → pnpm 10 setup(+cache)→ pnpm install --frozen-lockfile → pnpm test(turbo 全仓 vitest)→ 签名准备(条件)→ package → packaged E2E → SHA-256 checksums → 上传产物`。任一原生启动/迁移失败都会阻塞 Release。

### 为什么 CI 禁止交叉构建

CI 每个平台只在自己的 runner 上构建自己的产物,不用 `--mac --win` 之类的跨平台参数:

1. **better-sqlite3 ABI**:原生绑定按 Node ABI 预编译,Electron 使用不同 ABI。`scripts/ensure-electron-native.mjs` 在**当前** runner 上按 Electron headers 编译**当前 arch** 的影子副本(`apps/desktop/native/better_sqlite3.node`),经 `BETTER_SQLITE3_BINDING` 注入。一台机器交叉产出另一 arch/平台的包,会用错绑定(启动即崩溃)。
2. **平台原生依赖**:`@napi-rs/canvas` 等平台包通过 optionalDependencies 按**安装时**平台解析;交叉构建拿不到目标平台的二进制。
3. mac 的 `--mac` 脚本固定不带 win target;win 反之。矩阵中 mac 两个 arch 也是分开的 runner(`macos-15` 是 arm64,`macos-15-intel` 是 x64),由 `--arm64` / `--x64` 限定 electron-builder arch。

## 签名与 Notarization

签名步骤**仅在**(tag push,或 dispatch 且 `signed=true)**且**对应 secrets 存在时运行(fork/PR 上 secrets 为空,自动跳过)。secrets 只经 step `env` 映射注入,绝不写入仓库、日志或产物;证书 decode 到 runner 临时目录,`CSC_LINK`/`CSC_KEY_PASSWORD` 经 `GITHUB_ENV` 传递。

- **macOS**:electron-builder 用 `CSC_LINK`(Developer ID Application 证书的 base64 p12 文件)+ `CSC_KEY_PASSWORD` 签名(hardened runtime + entitlements 已在 `electron-builder.yml` 配置);`APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` 存在时自动 notarize 并 staple(dmg + zip 都会处理)。
- **Windows**:electron-builder 用 `CSC_LINK`(base64 pfx)+ `CSC_KEY_PASSWORD` 对 NSIS 安装包与 exe 做 Authenticode 签名。

### Secrets 清单

| 名称 | 内容 | 提供方 | 续期 |
|---|---|---|---|
| `MAC_CERTS` | Developer ID Application 证书(p12,base64) | Apple Developer Program 管理员 | 证书 1 年有效;Developer ID 证书在 Apple Developer 后台续期后重新导出 p12 |
| `MAC_CERTS_PASSWORD` | 上述 p12 的导出密码 | 同上 | 随证书导出设置 |
| `APPLE_ID` | 开发者 Apple ID 邮箱 | 同上 | — |
| `APPLE_APP_SPECIFIC_PASSWORD` | Apple ID 应用专用密码 | 同上 | [appleid.apple.com](https://appleid.apple.com) 生成;泄露或换设备时吊销重发 |
| `APPLE_TEAM_ID` | Developer Team ID(10 位) | 同上 | — |
| `WIN_CERTS` | 代码签名证书(pfx,base64) | 证书持有者(建议 EV 证书避免 SmartScreen 声誉累积) | 1–3 年,到期前向 CA 续期并重导出 pfx |
| `WIN_CERTS_PASSWORD` | 上述 pfx 的导出密码 | 同上 | 随证书导出设置 |

导出为 base64:

```bash
# macOS
base64 -i DeveloperID.p12 | pbcopy
# Windows(PowerShell)
[Convert]::ToBase64String([IO.File]::ReadAllBytes('codesigning.pfx')) | Set-Clipboard
```

> **正式版本号以 git tag 为准**:CI 在 tag 构建时执行
> `node apps/desktop/scripts/set-release-version.mjs vX.Y.Z`,把 tag 写入
> `apps/desktop/package.json`。产物名(`DreamHorse-<version>-...`)、
> `latest-*.yml`、运行期 `app.getVersion()` 与设置页「关于」区块因此自动一致,
> **不需要**手动改 package.json。只接受稳定的 `vX.Y.Z`;预发布或非法 tag
> 会在构建开始前失败。PR / 未打 tag 的构建使用仓库当前的版本号。

## Forma 建模组件

在桌面端左侧菜单的「插件」安装 Forma 时，DreamHorse 先校验插件包的大小和 SHA-256，再从官方 npm Registry 下载 `forma-3d@0.4.5` 并校验 SHA-512。两项校验通过后，桌面端切换到应用数据目录 `agent-plugins/packages/forma/` 下的新版本。后续 Agent 请求可读取 Forma Skill，并在 3D 摄影棚离线建模。建模在独立进程中执行，GLB 通过内存传给摄影棚入库。打包检查会拦截误带的 Forma 发布包、WASM 或旧版 Web Worker 文件。剧本、分镜等纯创作 Skill 可在左侧菜单的「技能」管理。

插件目录默认读取 DreamHorse Skills 的 GitHub Release。开发或验收时可用 `DREAMLOOM_AGENT_PLUGIN_CATALOG_URL` 指定 HTTPS 目录地址。纯创作 Skill 安装后会在后续 Agent 请求中采用插件版本，已编辑的 `~/.horse/skills` 副本继续优先。移除插件后，创作 Skill 使用随应用提供的版本，Forma Skill 和建模工具从 Agent 目录中撤下。

发布目录的插件条目可以附带 `localizations`，使用 `en` 和 `zh-CN` 作为键，各自提供 `name` 与 `description`。基础字段 `description` 填写英文。名称和简介分别回退到英语，其他界面语言也使用英文插件文案。现有发布条目的旧目录格式由桌面应用提供中英文兼容文案。

Forma 使用 GPL-3.0-or-later。许可证与对应版本的构建源码可在 [Forma v0.4.5 源码仓库](https://github.com/wrong-nebula/forma/tree/v0.4.5) 获取。

## 本地构建与发布

在源码仓库的待发布提交上创建稳定 tag，再从仓库根目录构建。以 `v0.2.1` 为例：

```bash
git tag -a v0.2.1 -m "DreamHorse 0.2.1"
pnpm package:desktop:mac:arm64 --tag=v0.2.1
pnpm package:desktop:mac:x64 --tag=v0.2.1
pnpm package:desktop:win --tag=v0.2.1
```

`--tag` 必须指向当前 `HEAD`。省略该参数时，构建自动读取 `HEAD` 上唯一的稳定 tag。
tag 的裸版本号进入安装包名称、Electron `app.getVersion()` 和「设置 → 关于」。
没有稳定 tag 的提交可以使用 `package.json` 默认版本，或用 `--version=1.2.3` 验收。
本地构建通过 electron-builder 的 `extraMetadata` 注入版本。

脚本自动完成 `pnpm install --frozen-lockfile --ignore-scripts` → script-core/Web/main
构建 → Electron 原生模块准备 → electron-builder → 必备资源与原生架构校验 →
SHA-256 输出 → 清理中间产物。electron-builder 始终带 `--publish never`,并设置
`CSC_IDENTITY_AUTO_DISCOVERY=false`;产物和 `SHA256SUMS-local-<target>-<arch>.txt`
位于 `apps/desktop/release/`。

构建结束后 `release/` 只保留最终安装包与校验文件;`win-unpacked/`、`mac-*/`、
`*.blockmap`、`*.exe.zip`、`latest*.yml` 与 `builder-debug.yml` 会在校验完成后删除。
需要打包产物 E2E 或 Windows 启动冒烟时,请在删除前运行(CI 保持现有完整流程)。

验收后，将对应版本的安装包和校验文件上传到下载仓库的 Release 草稿：

```bash
gh release create v0.2.1 -R DivXPro/Dream-Horse \
  --draft --target main \
  --title "Dream Horse 0.2.1" \
  --notes "Dream Horse 0.2.1 desktop installers." \
  apps/desktop/release/DreamHorse-0.2.1-* \
  apps/desktop/release/SHA256SUMS-local-{mac-arm64,mac-x64,win-x64}.txt
```

公开仓库的 tag 关联该仓库的 README 提交。源码提交和源码 tag 保留在私有仓库。
发布草稿前附上[第三方许可与对应源码说明](../vendor/dreamerbird/README.md#license-notes)。
本地未签名发行也走同一套内置在线更新流程；首次安装仍由用户手动下载安装包。

- Windows 本机构建按 Electron ABI 编译 `better-sqlite3`,需要 Visual Studio C++
  Build Tools 与 python3。
- macOS → Windows x64 构建从 `better-sqlite3` 官方 GitHub Release 下载匹配
  Electron ABI 的预编译模块,并校验 PE x64 格式;需要访问 GitHub。底层
  `pnpm --filter @dreamloom/desktop package:win` 仍只应在 Windows 上直接执行,
  Mac 请使用上面的根目录脚本。
- macOS 本机构建(目标 arch 与主机一致)按 Electron ABI 编译 `better-sqlite3`,
  需要 Xcode CLT 与 python3。
- macOS 跨 arch 构建(如 arm64 主机产 Intel 包)从 `better-sqlite3` 官方 GitHub
  Release 下载匹配 Electron ABI 的预编译模块,并校验 SQLite、canvas 与主程序的
  Mach-O arch;需要访问 GitHub。
- native 缓存同时记录 Electron 版本、目标平台、架构和准备方式,切换目标时会自动
  重新准备,不会把 Mac 二进制打进 Windows 包。

本地跑打包产物 E2E:

```bash
pnpm --filter @dreamloom/desktop test:packaged   # 产物缺失时整体 skip
node apps/desktop/scripts/win-launch-smoke.mjs   # Windows 最小冒烟
```

> 本地跑 `test:packaged` 前需退出已安装运行的 DreamHorse:单实例锁在
> `DREAMLOOM_USER_DATA_DIR` 生效之前获取,同机已有实例会让临时副本立即退出。
> CI runner 上没有这个冲突。

## 桌面 Agent 子进程

系统操作 Skill 随应用发布。创作 Skill 随安装包提供模板，桌面端启动时会在用户主目录生成可编辑的副本。内嵌 Agent 和桌面 Agent 子进程使用同一套路径。

| 平台 | 系统操作 Skill | 可编辑的创作 Skill |
| --- | --- | --- |
| macOS | `DreamHorse.app/Contents/Resources/agent/skills/system/` | `~/.horse/skills/` |
| Windows | `<安装目录>\resources\agent\skills\system\` | `%USERPROFILE%\.horse\skills\` |

在 Finder 按 `⌘⇧G` 可直接打开 `~/.horse/skills/`。每个创作 Skill 各有一个文件夹，可以修改其中的 `SKILL.md` 和 `references/`。工具在下次加载时读取修改后的内容。

升级后首次启动会补齐缺少的创作 Skill，并更新仍与上次发放内容完全一致的副本。包含用户修改的整个 Skill 文件夹会保留。安装包里的原始模板位于 `agent/creative-skill-templates/`，当本地副本缺失或入口无效时提供默认内容。公共 `.agents/skills/` 在自动扫描范围之外。 [Skill 维护说明](../packages/agent-runtime/agent-skills/README.md)

桌面端默认使用内嵌 Agent。设置 `DREAMLOOM_DESKTOP_AGENT_MODE=subprocess` 后启动应用，
可试用独立 Agent 进程。已有桌面实例需先退出，切回内嵌模式时移除该环境变量或设为 `embedded`。
从仓库启动时，先构建 Web，再运行桌面程序。

```sh
pnpm --filter @dreamloom/web build
DREAMLOOM_DESKTOP_AGENT_MODE=subprocess pnpm --filter @dreamloom/desktop start:embedded
```

每个桌面实例共用一个 Agent 子进程。子进程退出时，当前聊天请求会中断，系统 Server 继续提供编辑
和保存功能。每次启动应用后最多自动重启 Agent 两次，新请求会连接到新进程。

桌面窗口通过 `x-dreamloom-local-token` 访问回环 API。Agent 子进程通过系统 Server 签发的
15 分钟 Ed25519 `app-api` 凭证回调。凭证绑定剧目、用户和会话，签名私钥保留在主进程。
系统 Server 按 HTTP 方法和路由白名单放行，每次都核验实际会话归属和用户当前的剧目成员权限。

两种模式都从系统 Server 获取当前模型设置。在设置页切换内置或自定义供应商并保存后，
同一会话的下一轮聊天和下次生成会话标题都会使用新配置。正在生成的回复用本轮开始时的配置完成。
系统 Server 按请求向桌面子进程传递选中供应商的连接参数和密钥。

Camera Studio 在每轮桌面聊天开始时绑定当前窗口和场景。子进程通过 IPC 请求主进程执行
摄影棚命令。关掉场景再打开，上一轮的命令不能操作新打开的场景。通过制片工具明确打开胶片
所关联的场景后，本轮可以操作该场景。取消聊天、结束轮次或子进程退出时，主进程取消待处理命令。

导出到文件时由桌面显示保存对话框，取消会返回取消回执。指定胶片时，媒体上传期间可以继续编辑剧目。
系统 Server 在提交前核验当前会话、成员权限和胶片挂接，在同一事务中登记媒体资产并写入胶片节点，
再返回保存回执。提交前取消导出或解除挂接会清理本次暂存的媒体。该轮签名委托只在轮次有效期间
额外允许列出本剧目摄影棚，以及向关联胶片保存摄影棚导出的图片和视频。

## 原生 OCR helper

扫描版 PDF 的 OCR 引擎按平台分发,相关源文件在 `apps/desktop/native-src/`:

| 平台 | helper | 构建方式 | 打包位置 |
|---|---|---|---|
| macOS | `vision-ocr`(Vision.framework) | `scripts/build-native-helpers.mjs` 在 darwin 上用 `swiftc` 分别编译 arm64 / x86_64,再 `lipo` 成 universal binary,权限 0755;需要 Xcode CLT | `Contents/Resources/app.asar.unpacked/native/vision-ocr` |
| Windows | `windows-ocr.ps1`(Windows.Media.Ocr) | 所有平台直接复制,不需要编译 | `resources/app.asar.unpacked/native/windows-ocr.ps1` |

- `pnpm build`(`apps/desktop`)会先跑 `build-native-helpers.mjs` 生成 `native/`;
  `electron-builder.yml` 通过 `files: native/**` 收进 asar,并用
  `asarUnpack: native/**` 解包到 `app.asar.unpacked/`——asar 虚拟路径虽然
  `existsSync` 为真,但 `child_process` 无法执行。
- 运行时 `src/runtime.ts` 的 `resolveNativeAsset` **优先**返回 unpacked 路径,
  注入 `OCR_VISION_CMD` / `OCR_WINDOWS_SCRIPT`;同时注入
  `OCR_CACHE_DIR=<userData>/ocr`;Windows 注入 `OCR_AUTO_INSTALL=1` 预热
  tesseract,macOS 使用内置 Vision 且关闭该下载(见
  `docs/desktop-release-checklist.md` 第 4 节的行为说明)。
- 签名构建中 helper 位于 App bundle 内,electron-builder 会随嵌套二进制一起
  签名;`codesign --verify --deep --strict` 覆盖它。签名/公证配置见下文。
- 打包冒烟:`apps/desktop/scripts/check-ocr-helper.mjs <DreamHorse.app>` 断言
  unpacked helper 存在且可执行、用 `@napi-rs/canvas` 生成含「内景 火车车厢」
  的 PNG 送入 helper 并校验中文返回、已签名构建验签通过(未签名明确跳过)。
  `smoke-packaged.sh` 在给临时副本改 bundle/重签**之前**调用它,并默认使用
  `release/` 下唯一的 mac zip:

  ```bash
  cd apps/desktop
  node scripts/check-ocr-helper.mjs /path/to/DreamHorse.app   # 单独校验
  bash scripts/smoke-packaged.sh                              # 解包 + 应用启动冒烟
  ```

## 数据目录(dev / 正式隔离)

| 形态 | 应用文件夹 |
|------|-----------|
| 正式打包 app | 系统应用数据目录下的 `DreamHorse` |
| dev shell / 本地未打包验证 | 同一位置的 `DreamHorse Dev` |

升级时继续使用现有的 `DreamLoom`、`@dreamloom/desktop` 或独立的 `DreamLoom Dev` 应用目录。显式传入的 `--user-data-dir` 优先，`DREAMLOOM_USER_DATA_DIR` 可指定查找数据根目录设置的位置。

「设置 → 通用 → 数据根目录」选择一个空文件夹。在下次启动时，数据库 `app.db`、媒体 `assets/` 和模型配置密钥会复制到新根目录。以前单独选择过的媒体目录会一并归入 `assets/`。复制成功后才启用新目录，原文件保留。应用目录下的 `data-root.json` 保存选中的位置。

## Windows 托盘行为

Windows 点击窗口右上角的关闭按钮会将应用收进任务栏通知区域。点击托盘图标，或在右键菜单
选择「显示梦马」可恢复窗口；选择「退出」或在应用顶部选择「文件 → 退出」可结束应用。

## Windows E2E 范围(有意收窄)

mac 两个 job 跑完整 packaged Playwright 规格(4 个测试:中文路径持久化、令牌隔离、单实例、Stage 路由无未捕获异常,见 Task 7)。Windows job 只跑 `scripts/win-launch-smoke.mjs`:启动 `win-unpacked/DreamHorse.exe` → 等待 userData 目录内 `app.db` 出现(证明 Electron ABI 的 better-sqlite3 绑定与迁移成功)→ 确认进程存活 → 结束。

原因:Task 7 的启动策略中「去 quarantine + ad-hoc 重签」是 mac 专属;`_electron.launch` 驱动在 Windows runner 上未经真实验证。**这是有记录的缺口**,不是遗漏——未来在 Windows runner 上验证通过后,把 Windows job 的 E2E 步骤换成 `pnpm --filter @dreamloom/desktop test:packaged`(布局表 `e2e/executable.ts` 已含 `win32/x64` 条目)。

## 在线更新

已打包的桌面端在每次启动时自动读取公开下载仓库 `DivXPro/Dream-Horse` 的最新正式 Release，
之后每小时自动重新检查一次。
主进程将稳定 tag `vX.Y.Z` 与 `app.getVersion()` 比较，按系统和架构选取对应的
`DreamHorse-<version>-mac-arm64.zip`、`-mac-x64.zip` 或 `-win-x64.exe`。
本地构建按此命名上传安装包即可，更新检查使用 GitHub API 返回的附件大小和 SHA-256。

检测到更新时，左侧菜单的头像上方出现下载按钮。点击后开始下载安装包，圆环显示进度。
下载完成并通过 SHA-256 校验后，macOS 会解压 ZIP 并核对 `CFBundleIdentifier`
（`com.dreamloom.app`）与目标版本；Windows 使用已校验的 NSIS 安装包。随后应用自动退出，
由独立 helper 等待主进程结束后替换或安装新版本并重新启动。macOS 替换失败会回滚并重新
打开旧版本，不再要求用户手动打开 DMG 拖入「应用程序」。下载失败后可再次点击重试；
自动检查失败只写入主进程日志。

macOS 应用名称菜单和 Windows 的「文件」菜单提供「检查更新」。点击后重新查询，
发现新版本时对话框会询问是否立即更新；确认后直接下载、安装并重启。对话框也会提示
已是最新版本、暂无适用安装包或检查失败。检查失败后可从菜单重试。

`DREAMLOOM_DISABLE_AUTO_UPDATE=1` 可关闭更新检查。开发模式默认关闭，
打包 E2E 和 Windows 启动冒烟也通过此变量关闭检查。

CI 为旧客户端生成兼容元数据。正式 tag 构建将两种 macOS 架构的 `latest-mac.yml`
交给 `apps/desktop/scripts/merge-updater-meta.mjs` 合并，再将合并文件和 Windows 的
`latest.yml` 随同一次 CI 构建的安装包发布。

## 故障排查

- **`ensure-electron-native` 编译失败**:mac 需 Xcode CLT + `python3`(`xcode-select --install`;GitHub `macos-*` runner 自带);Windows 需 Visual Studio Build Tools(C++ 工作负载)与 `python3`(`windows-latest` 自带)。
- **`pnpm install --frozen-lockfile` 失败**:lockfile 漂移,重新生成并提交 `pnpm-lock.yaml`。
- **mac E2E 起不来(arm64)**:未签名/ad-hoc 产物被 Gatekeeper 拦;E2E 已内置复制 + 去 quarantine + 重签,CI 无需人工干预。
- **notarize 超时/被拒**:确认 `APPLE_TEAM_ID` 与证书 Team 一致、app-specific password 未过期;`xcrun notarytool history --apple-id ... --team-id ...` 查状态。
- **Windows 签名被跳过**:检查 `WIN_CERTS`(base64 无换行)与 `WIN_CERTS_PASSWORD`;electron-builder 对 NSIS 只签安装包与 uninstaller。

## 已知遗留

- **图标仍是 electron-builder 默认**(Task 6 deferred minor):正式发布前需补 `build/icon.icns` / `icon.ico`;不阻塞构建与签名,只影响观感。
- **从已发布的 v0.2.1 升级**需从公开 Release 安装包含在线更新功能的版本。该版本可在左侧菜单提示后续更新。
