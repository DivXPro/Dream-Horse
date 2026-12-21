# Wrangler 插件发布产物

插件注册表使用公开仓库 [DivXPro/Dream-Horse-Plugins](https://github.com/DivXPro/Dream-Horse-Plugins)。读取入口为 `main` 分支根目录中的 `catalog.json`，安装资产存放在不可变的 GitHub Release 中。

## 主程序同步

交互工坊、编辑器和播放器统一通过主程序服务端读取 GitHub 插件目录。服务端目录缓存有效期为五分钟，工坊的「刷新组件」会立即重新取目录。编辑器为新选择提供每种交互模板的最新兼容版本，已有节点按保存时的插件 ID 和版本加载。选择新版本后仍需保存节点。

插件、预演资源和插件专用运行时从 GitHub Release 按需获取。首次加载需要访问 GitHub。服务端下载后校验插件及其固定依赖，并将资产存放在数据目录的 `interaction-plugins/` 下。GitHub 不可达时，已缓存的版本仍可使用。

服务端可用 `INTERACTION_PLUGIN_REGISTRY_REPO` 指定同样结构的可信 GitHub 仓库，用 `INTERACTION_PLUGIN_REGISTRY_ENABLED=0` 关闭远程注册表。远程模块会在应用页面中执行，仓库发布权限应只授予插件维护者。

## 仓库契约

```json
{
  "schemaVersion": 1,
  "plugins": [
    {
      "id": "example",
      "version": "1.0.0",
      "hostApi": 1,
      "sha256": "<plugin.json.gz 的 64 位小写十六进制摘要>",
      "requires": { "three": "0.185.1" }
    }
  ],
  "runtimes": [
    { "id": "three", "version": "0.185.1", "sha256": "<runtime.mjs 的摘要>" }
  ]
}
```

`requires` 可省略。存在时，它按运行时 ID 固定精确版本。可选的 `authoring` 沿用播放器目录的原始结构，所有素材 URL 使用 `./samples/...` 等包内相对地址。配置了 `authoring.agentGuide` 的发布包会包含 `./agent-guide.md`，与模块和其他资产一起进行摘要校验。

| 条目 | Release tag | 资产 |
| --- | --- | --- |
| 插件 | `${id}-v${version}` | `plugin.json.gz` |
| 运行时 | `runtime-${id}-v${version}` | `runtime.mjs`，以及 `LICENSE.txt` 或 `NOTICE.txt` |

`plugin.json.gz` 包含以下结构的 UTF-8 JSON，文件内容用标准 base64 编码，再对整个 JSON 进行 gzip 压缩。

```json
{ "schemaVersion": 1, "files": { "plugin.mjs": "<base64>", "samples/demo.webm": "<base64>" } }
```

插件条目摘要取压缩后的 `plugin.json.gz` 字节。运行时条目摘要取原始 `runtime.mjs` 字节。两者都用小写十六进制。gzip 头不含时间戳或文件名，因此相同输入重复构建得到相同字节。

## 一键发布

在项目根目录执行。首次使用需要通过 `gh auth login --hostname github.com` 登录具有发布权限的账号。

```bash
pnpm plugins:release card-box --dry-run
pnpm plugins:release card-box --publish
pnpm plugins:release incoming-call-3d --bump minor --publish
```

命令读取 GitHub 目录，选择插件在本地目录中的最高版本作为构建输入。远端已有该插件时默认在已发布的最高版本上升一个 patch，也可用 `--bump minor` 或 `--bump major`。首次发布或本地目录已声明更高版本时，默认采用本地版本。可以用 `--version X.Y.Z` 指定目标版本。

命令独立构建插件，打包指定插件和所需资源，将包内预演引用更新到发布版本，校验 GitHub Release 附件后更新目录。远端已有的相同运行时会复用。省略 `--publish` 时只执行构建和发布预检。

已单独构建的插件可通过 `--catalog` 指定播放器目录文件，资产默认从该文件所在目录读取。需要时可用 `--root` 指定资产目录、用 `--public-root` 指定根路径缩略图目录。

```bash
pnpm plugins:release registry-demo --catalog scripts/fixtures/registry-demo/catalog.json --dry-run
```

发布中断时，保持相同源码，使用终端显示的 `--version X.Y.Z` 重试。已存在的 Release 通过摘要校验后可继续更新目录。使用 `--out .tmp/card-box-release` 可保留打包产物，直接交给底层发布命令重试。

## 手动打包

用插件构建脚本生成独立的版本化模块、目录和样片。

```bash
node scripts/build-wrangler-plugins.mjs --out .tmp/wrangler-plugin-publication/assets
node scripts/prepare-wrangler-plugin-publication.mjs \
  --root .tmp/wrangler-plugin-publication/assets \
  --out .tmp/wrangler-plugin-publication/seed
```

`--root` 指向含 `catalog.json` 的插件资产目录。新增独立插件时可用 `--catalog` 传入自己的播放器目录文件。

```bash
node scripts/prepare-wrangler-plugin-publication.mjs \
  --catalog scripts/fixtures/registry-demo/catalog.json \
  --root scripts/fixtures/registry-demo \
  --base-catalog .tmp/wrangler-plugin-publication/seed/catalog.json \
  --out .tmp/wrangler-plugin-publication/demo
```

- `moduleUrl` 指向 `./` 开头的本地 `.mjs` 文件。脚本发布这个单文件模块和目录中声明的预览素材，入口统一写成 `plugin.mjs`。构建时关闭 source map，脚本会拒绝含 `sourceMappingURL` 的模块。
- `authoring.preview.manifestUrl` 必须指向本地 JSON 文件，`preview.media` 必须指向本地视频或音频。两者保留包内相对路径。素材路径和符号链接目标均限定在指定根内。
- `authoring.agentGuide` 指向资产目录内的相对 `.md` 路径，内容须为非空 UTF-8，大小最多 64 KiB，文件及其父路径均不可使用符号链接。写入发布包后统一使用 `./agent-guide.md`。增改说明时发布新版本。
- 根路径 `thumbnailUrl`（例如 `/interaction-thumbnails/x.webp`）从 `--public-root` 读取，收入 `samples/interaction-thumbnails/x.webp`，目录中的地址改为相对地址。网络 URL 被拒绝。
- 重复发布应使用同一 Node 和 zlib 版本，首次构建用的版本可通过 `node -p 'process.versions'` 记录。
- `--base-catalog` 合并已发布目录。完全相同的插件或运行时条目原样保留。同 ID 同版本的摘要或描述有改动时，脚本报 `Immutable ... collision`，必须升版本。
- `--out` 必须是新目录。脚本完成输入检查后写 Release 资产，最后写 `catalog.json`。
- 运行时版本从 `packages/wrangler-plugin-runtimes/package.json` 读取。新插件需要已有运行时时，可通过 `--base-catalog` 引用相同的固定版本，无需再打包运行时。

## 运行时许可

Three.js `0.185.1` 的发布产物附带安装包中的 MIT `LICENSE.txt`。Vite 产物保留 Three.js 的 MIT 版权注释。

发布的 GSAP `3.15.1` 是 DreamHorse 播放器使用的运行时。`runtime.mjs` 和随附的 `NOTICE.txt` 都保留了 GSAP core 和 CSSPlugin 的专有声明。准备命令核对这些声明，并对原始运行时字节取摘要。许可条款见 [GSAP Standard License](https://gsap.com/standard-license)。

## 手动发布

1. 准备 seed 目录并确认其中每个资产均获准公开。插件或运行时有改动时使用新版本。
2. 确认 `gh auth status --hostname github.com` 通过。账号需要仓库 Contents 写权限和读取不可变 Release 设置的权限，`main` 分支须有初始提交。
3. 先执行 `--dry-run`。脚本核对目标仓库、公开可见性、默认分支和不可变 Release 设置，再校验本地资产及已发布资产，打印将创建的 Release 和目录更新计划。
4. 用 `--publish` 执行发布。缺失的 Release 从 `main` 创建，上传后逐个下载并校验。脚本使用读取时的 `catalog.json` blob SHA 进行 Contents API 条件更新，再按返回的提交 SHA 回读确认。如果并发更新导致冲突，重跑会读取新目录并复用已验证的 Release。

```bash
node scripts/publish-wrangler-plugin-registry.mjs \
  --out .tmp/wrangler-plugin-publication/seed \
  --dry-run

node scripts/publish-wrangler-plugin-registry.mjs \
  --out .tmp/wrangler-plugin-publication/seed \
  --publish
```

发布脚本默认只读。它在 `DivXPro/Dream-Horse-Plugins` 的当前目录上合并，因此也可以传入只含新插件的准备目录。已有条目按版本验证，轨迹中出现名称或摘要不一致时，在更新目录前中止。若 `gh release create` 被中断并遗留草稿，可在 GitHub 检查草稿和资产已上传情况后完成草稿，再重跑命令。

## 浏览器验收

准备目录 `.tmp/wrangler-plugin-publication/demo` 中的 `registry-demo` 是新插件路径的确定性集成样例：

- 组件为 `registry-demo@1.0.0`，显示名为 **Registry Demo**。
- 在工坊使用当前目录同步操作刷新。在发布前列表中找不到该组件，发布后不必重新构建 Web 应用即可看到。
- 打开预览，播放 10 秒纯色样片，等约一秒后点击 **Confirm demo**。片尾显示 **Registry demo complete.**。可先修改 **Button label** 并核对预览中按钮使用修改后的文字。播放器的回退按钮显示 **Continue demo**。
- 如果样片播完时没有选择，普通继续线显示 **Registry demo skipped.**。

样例模块、V2 清单、10 秒 320×180 WebM 视频和目录都位于 `scripts/fixtures/registry-demo/`。样例通过公开目录发现，发布产物只包含该目录中的模块和样片。单独验收新插件时，省略准备命令中的 `--base-catalog`，即可生成只包含该样例的 `catalog.json` 和 `releases/registry-demo-v1.0.0/plugin.json.gz`。

## Agent 说明

互动影游 Agent 用 `get_interaction_component_guide({})` 发现版本和说明可用性，并用 `get_interaction_component_guide({ id, version })` 读取精确版本。已有节点使用保存时的版本。旧发布包省略说明时回执的 `guide` 为 `null`。

说明应包括组件各字段的配置顺序、槽位和完成规则、素材与变量引用、结果去向，以及如何从保存后的场次试播。新插件随 Release 提供自己的说明即可进入同一套工具流程。

## 回归验证

```bash
node scripts/with-temp-dir.mjs node --test scripts/prepare-wrangler-plugin-publication.test.mjs
```

测试覆盖确定性重建、精确 base64 内容、缩略图归位、新 ID 合并、版本冲突、缺失运行时、路径越界及 source map 拒绝。发布测试用本地模拟 `gh` 验证只读预检、上传后下载校验、已有 Release 复用、Contents SHA 冲突和摘要不一致。
