# DreamLoom 桌面端发布检查单(runbook)

本文档是桌面版(Electron)首个**手动下载**发行版的发布 runbook:发布前门禁、
发布流程、回滚步骤、首版已知限制,以及用户数据/备份说明。构建、签名与 CI
细节见 [desktop-packaging.md](desktop-packaging.md);实现历程见
`.superpowers/sdd/2026-11-07-desktop-release/`。

> **首版范围声明**:这是第一个桌面版本。它是「手动下载安装包」形态。自动更新
> 代码(electron-updater,Task 10)已随本版激活,但**保持 OFF 状态对外**:
> 它被「真实上一版升级验收」门禁阻塞——首版不存在旧桌面包,客户端检查不到
> 任何更新元数据;该验收在本版发布后、下一版开发前完成并记录,通过前任何
> 对外表述不得暗示本版支持自动更新或「所有 Provider 桌面可用」。

## 1. 发布前门禁(全部通过才可打 tag)

- [ ] **版本号已提升**:`apps/desktop/package.json` 的 `version` 当前是
      **`0.0.10`**。Workflow 不会代做版本提升;产物文件名
      (`DreamLoom-<version>-...`)、GitHub Release tag 都以它为准。打正式
      tag 前必须改成真实的 `X.Y.Z`。
- [ ] **干净机器人工验收**(Task 9 评审 deferred Minor,逐目标平台执行):
      在**未装 Node/pnpm/Tesseract**、未跑过本项目的干净机器(或等价干净
      虚拟机/新系统用户)上,对每个目标平台(macOS arm64 / macOS x64 /
      Windows x64)用正式安装包走完整流程:**安装 → 首次启动迁移 → 创建剧目
      → 配置 Provider Key → Agent SSE 对话 → 直接上传/base64 型图像生成
      → 文本型 PDF 解析 → **扫描版(图片型)PDF OCR(行为见第 4 节,各平台
      按本节 Windows 手工 smoke 验证)** → 退出重启后剧目/设置/资产全部保留**。
      任一步失败即 blocker,修复后重跑。验收记录附在发布记录(第 2 节表格)中。
- [ ] **全量回归通过**(在本机执行并留痕,模板见文末「回归记录」):

      ```bash
      pnpm build
      pnpm lint        # 注意:CI 只跑 pnpm test,lint 只在本地把关
      pnpm test        # turbo 全仓 vitest
      # Mac 上额外:打包产物 E2E(产物缺失/过期先跑 package:mac)
      pnpm --filter @dreamloom/desktop test:packaged
      ```

- [ ] **合并 PR 的 CI 全绿**:`desktop-release.yml` 在 PR 上跑未签名构建 +
      全量测试 + packaged E2E。**重点观察首个 Windows job**——本分支是
      第一次跑 `windows-latest` job,签名 secrets、NSIS 打包与启动冒烟都有
      首跑风险;如失败,按 desktop-packaging.md「故障排查」处理后再合。
- [ ] **latest-mac.yml 双 arch 已合并**(Critical 门禁):electron-builder
      在 mac 上不区分 arch 命名,两个 mac job 各产出一份只引用本 arch zip
      的 `latest-mac.yml`;release job 已按 slug 分目录下载并合并 files[]
      (CI 内嵌自动断言,缺任一 arch 即失败)。**发布前人工复核** Release
      资产中的 `latest-mac.yml` 同时列出 `-mac-arm64.zip` 与 `-mac-x64.zip`
      并留痕;只列出一个 = 另一 arch 的 Mac 会被提供错误架构的包,禁止发布。
- [ ] **OCR 运行时资产已发布**(Task 9):`ocr-runtime-v1` Release 可访问
      (`curl -fsSL .../releases/download/ocr-runtime-v1/manifest.json`),且
      manifest `assets` 含 `win32-x64` 键。**macOS 不发布也不下载** tesseract
      资产(Vision 即兜底);Windows 系统 OCR 不可用时依赖该资产,桌面启动即
      后台预热下载。资产或版本变更只能发新 tag 并 bump `OCR_ASSET_VERSION`
      (见 [desktop-ocr-assets.md](desktop-ocr-assets.md)),禁止就地改已发布
      资产。
- [ ] **图标资产已替换**(仅正式对外分发要求):当前仍是 electron-builder
      默认图标(Task 6 deferred minor),需补 `apps/desktop/build/icon.icns`
      与 `icon.ico`。内部测试发布不阻塞;面向真实用户的分发**必须**完成,
      否则此列为 blocker。

## 2. 发布流程

1. **打 tag**:格式 `vX.Y.Z`,且 `X.Y.Z` 与 `apps/desktop/package.json`
   的 `version` 一致。push tag 触发 `desktop-release.yml` 正式构建。
2. **CI 做什么**:三目标原生矩阵(macos-15 arm64 / macos-15-intel x64 /
   windows-latest x64)各自 `pnpm test` → 条件签名(mac 签名 + notarize,
   win Authenticode)→ 打包 → packaged E2E(mac 完整 Playwright 4 测试;
   Windows 启动冒烟)→ 生成 `SHA256SUMS-<slug>.txt` → 上传产物。三目标
   全部成功后,`release` job 汇总产物创建/更新 **GitHub Release**。
3. **产物落点**:GitHub Release 资产,命名
   `DreamLoom-<version>-mac-arm64.dmg` / `-mac-x64.dmg` /
   `-win-x64.exe`(NSIS)+ 各平台 zip、`SHA256SUMS-*.txt`,以及 updater
   元数据 `latest-mac.yml`(mac,含 blockmap)与 `latest.yml`(Windows)。
   元数据只由正式 tag 构建经 CI 上传(tag-only 步骤),PR/未签名构建的
   `release/latest-*.yml` 不得外传(机制见 desktop-packaging.md「自动更新」)。
   `latest-mac.yml` 由 release job 合并两个 mac job 的同名文件而成,
   files[] 必须同时含 arm64 与 x64 的 zip(见第 1 节门禁)。
4. **发布记录**(每次发布填写,发布文件本身不入 Git):

   | 项 | 值 |
   |---|---|
   | 版本 / tag | |
   | 源 commit | |
   | 签名状态 | mac:已签名+notarized? Windows:已签名? |
   | 各产物 SHA-256 | (见 `SHA256SUMS-*.txt`) |
   | 已知限制 | (见第 4 节,原样附在 Release notes) |

5. **用户侧 SHA-256 校验说明**(写进 Release notes 或下载页):

   ```bash
   # macOS / Linux:在下载目录执行
   shasum -a 256 -c SHA256SUMS-mac-arm64.txt   # 或手动比对单文件:
   shasum -a 256 DreamLoom-<version>-mac-arm64.dmg
   ```

   ```powershell
   # Windows PowerShell
   Get-FileHash .\DreamLoom-<version>-win-x64.exe -Algorithm SHA256
   ```

## 3. 回滚

1. **停止分发新版本**:把 GitHub Release 改为 pre-release/撤下下载链接,
   阻断新用户拿到坏包。已安装的用户另行公告。
2. **恢复上一版本安装包链接**:重新指向上一版(首版之前无桌面版,则直接
   撤下全部桌面下载入口)。
3. **保留用户数据目录,不做任何清理**:卸载默认不删数据——mac 拖入废纸篓、
   Windows 走 NSIS 卸载都不会触碰数据目录(见第 5 节路径)。回滚只动安装包,
   绝不替用户删/改数据。
4. **降级风险声明**:
   - **回滚 App 是安全的**:装回旧版安装包即可,数据目录向前兼容读取。
   - **回滚数据是不安全的**:sqlite 迁移是 forward-only,高版本运行过的
     `app.db` 可能被写入新格式,低版本 App 打不开。只回滚安装包,不要回滚
     数据目录;若必须恢复旧数据,只能用**旧版本 App + 当时的整目录备份**。

## 4. 首版已知限制(对外明示,不写营销话术)

- **自动更新保持 OFF(门禁未过)**:updater 代码已内置(Task 10),但首个
  版本**不对外开放自动更新**——更新仍 = 下载新安装包重装。只有在「安装上一
  正式版 → 升到新版 → 数据迁移、Provider 设置、剧目与资产全部可用,且签名
  无效更新包被拒绝安装」的**真实上一版升级验收**通过并记录后,才可在后续
  版本中宣称支持自动更新。验收未过前,Release notes 与对外物料不得提及
  自动更新;测试/排查可用 `DREAMLOOM_DISABLE_AUTO_UPDATE=1` 彻底关闭
  updater(不注册监听、不发网络请求)。
- **OCR(扫描版/图片型 PDF)**:文本型 PDF 仍直接解析文字层;扫描版按平台走
  以下链路,失败时返回明确错误码,App 其余功能不受影响、可继续使用:
  - **macOS**:系统 Vision 内置(随包编译为 `vision-ocr` helper,经
    `app.asar.unpacked/native/` 分发并随 App 一起签名),开箱即用,
    **不下载**任何 OCR 组件、不需要联网。桌面启动的后台预热可能探测一次
    manifest,但 macOS 没有对应资产,不会产生下载。
  - **Windows**:优先用系统自带 Windows.Media.Ocr。桌面**启动即在后台预热**
    下载原生 tesseract(失败只记日志,不影响启动);系统 OCR 不可用(含
    缺少中文语言包)时直接使用缓存里的 bundle,无需再等下载。安装包本身
    **不预置** tesseract 二进制,也不要求用户机器预装。资产构建与发布见
    [desktop-ocr-assets.md](desktop-ocr-assets.md)。
  - **错误码**(`read_attachment` 返回值):
    - `OCR_ENGINE_UNAVAILABLE`:没有任何可用引擎(系统 OCR 不可用、无缓存、
      清单无当前平台资产,或自动下载未启用);
    - `OCR_LANGUAGE_MISSING`:引擎存在但缺少请求的语言数据(如 tesseract
      无 `chi_sim`/`eng`);
    - `OCR_DOWNLOAD_FAILED`:自动下载/解压 OCR 组件失败(离线且无缓存时通常
      是它)。
  - **离线说明**:离线时 macOS 不受影响;Windows 在系统 OCR 可用或 tesseract
    已缓存时也不受影响。离线 + 系统 OCR 不可用 + 无缓存时,会先尝试下载并
    按失败环节返回上述错误码之一(不会静默成功或崩溃)。
  - **Windows 手工 smoke(发布前在干净 Windows x64 机器执行)**:
    - 说明:桌面启动会**创建** `%APPDATA%\DreamLoom\ocr\` 并在后台预热下载
      tesseract(成功时落在 `ocr\tesseract\1\win32-x64\`)。目录存在本身不再
      能证明「本次读取走了系统 OCR / 没有下载」,按下面两轮的**返回文本与是否
      阻塞**判断。
    - *有中文语言包*:确认系统已安装「中文(简体,中国)」语言及其 OCR
      可选功能(Settings → Time & language → Language & region → 中文 →
      Language options → Optional language features,或
      `Get-WindowsCapability -Online | Where-Object Name -like 'Language.OCR*'`
      应看到 `zh-CN` 已安装)。导入一份中文扫描版 PDF 并让 Agent 读取附件
      → 应返回中文文本,且读取不因等待下载而卡住(系统引擎是链上第一个)。
    - *无中文语言包*:移除中文语言/OCR 组件(仅留英文),启动前设置
      `OCR_LANG=chi_sim` 强制请求中文;断网启动后读取同一附件 → 不得崩溃或
      卡住,应返回明确错误码(`OCR_ENGINE_UNAVAILABLE` 或
      `OCR_DOWNLOAD_FAILED`,取决于下载是否已进行到可映射的失败);恢复联网,
      等后台预热完成后再次读取 → 应命中 `%APPDATA%\DreamLoom\ocr\tesseract\`
      下的 tesseract 并成功识别(之后断网仍可用)。
    - 两轮都确认 App 其余功能(新建剧目、文本型 PDF、Provider 配置)不受
      影响;把结果与错误码记入发布记录。
- **需要公网素材 URL 的 Provider 不可用**:桌面端 server 只监听
  `127.0.0.1`(随机端口 + 本地令牌),设置页的「素材公网地址」
  (`IMAGE_GEN_PUBLIC_BASE_URL` / `VIDEO_GEN_PUBLIC_BASE_URL`)在桌面端
  无法满足——厂商服务器拉取不到 localhost。直接上传/base64 内联型
  Provider(如 OpenAI 图像、Imagen、Seedream、MiniMax)可用;URL-only
  型(如 Kling 官方图片、Kling 4.0 视频)在桌面端不可用。**不得宣称所有
  Provider 桌面可用。**
- **平台覆盖**:只构建 macOS arm64、macOS x64、Windows x64。**Linux 未
  构建;Windows arm64 未构建。**
- **图标为 electron-builder 默认**(见第 1 节门禁)。

## 5. 用户数据与备份

- **数据目录**(首次启动自动创建;运行前设 `DREAMLOOM_USER_DATA_DIR`
  可整体迁移到自定义位置):
  - macOS:`~/Library/Application Support/DreamLoom/`
  - Windows:`%APPDATA%\DreamLoom\`
- **目录内容**:`app.db`(sqlite,全部结构化数据)+ `assets/`(本地素材
  对象存储)。备份 = 备份整个目录。
- **备份步骤**:完全退出 App(菜单退出,确保后台无进程)→ 整体复制数据
  目录到备份位置。建议每次大版本升级前备份。
- **恢复步骤**:完全退出 App → 用备份目录整体替换数据目录 → 启动 App。
  注意第 3 节的降级风险:备份只能恢复给**同等或更高版本**的 App。
- **卸载不删数据**:卸载(或删除)App 后数据目录仍在,重装后原数据直接
  可用;想彻底清空需手动删除上述目录。

## 6. 回归记录(每次发布前更新)

| 日期 | 源 commit | 命令 | 结果 |
|---|---|---|---|
| 2026-11-07 | `330f529` | `pnpm build` | 通过(turbo 5/5 tasks) |
| 2026-11-07 | `330f529` + lint 修复 | `pnpm lint` | 通过(5/5;修复了 `ChatPanel.test.tsx` 一处 `this` 隐式 any,见下) |
| 2026-11-07 | 同上 | `pnpm test`(turbo 全仓) | 通过(8/8 tasks) |
| 2026-11-07 | 同上 | `pnpm --filter @dreamloom/desktop test:packaged` | 通过(macOS arm64 产物 `DreamLoom-0.0.0-mac-arm64.dmg`,4/4 Playwright) |

基线 commit `330f529`;lint 修复为 `2bc11c5`,回归在含该修复的工作树上执行。

详细计数与注意事项:

- **build**:5/5 turbo tasks 成功。
- **lint**:首跑失败,`apps/web/src/agent/ChatPanel.test.tsx:255` TS2683
  (`mockImplementation(function () {...})` 的 `this` 隐式 any,自 `9cd5ed2`
  起存在,CI 不跑 lint 故未被发现);加 `this: HTMLTextAreaElement` 标注后
  全绿(修复见提交 `fix(web): annotate this in scrollHeight mock`)。
- **test**:逐包全量(不走 turbo 缓存,顺序执行)结果——script-core
  212/212(30 文件)、script-react 302/302(33 文件,须用包内脚本
  `vitest run --root ../.. --project script-react`,直接 `npx vitest run`
  会误收 playground 的 Playwright spec)、server 560/560(64 文件)、
  web 692/692(83 文件)、desktop 33/33(4 文件),合计 1799 通过。
  注意:全仓**并行**跑时两个既有计时敏感用例在机器满载下会偶发失败
  (`server/test/genjobs-sweep.test.ts` 的间隔推进断言、
  `web MessageList` 的 rAF 平滑滚动断言),单独重跑均稳定通过;二者均为
  本分支之前就存在的测试,与桌面改动无关,未做修改。
- **test:packaged**:4/4 通过(中文路径持久化、令牌隔离 401、单实例、
  Stage 路由无未捕获异常)。本机为 macOS arm64;产物构建于 2026-11-07,
  期间应用代码(src/与依赖)无变更,仅 CI 脚本与测试文件有更新。
