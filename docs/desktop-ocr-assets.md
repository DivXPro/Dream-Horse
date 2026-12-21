# 桌面端 OCR 运行时资产

桌面安装包**不捆绑** tesseract。按 spec 决策,**macOS 不发布 tesseract 资产**:
系统 Vision helper 随包编译分发,就是 macOS 的兜底。Windows 在系统
Windows.Media.Ocr 不可用(或语言包不符)时,server 端 provisioner
(`packages/agent-runtime/src/agent/attachments/ocr/provision.ts`)按 `win32-x64` 从
GitHub Release 下载原生 tesseract 归档,校验 sha256 后解压到
`<dataDir>/ocr/tesseract/<assetVersion>/<key>/`。

运行时行为:

- **macOS**:不下载任何 OCR 组件。桌面启动的后台预热仍会探测一次 manifest
  (provisioner 先读清单,发现没有 `darwin-*` 资产后返回),但不会下载归档。
- **Windows**:系统 OCR 可用时直接用系统引擎;桌面启动即在后台预热下载,
  等系统 OCR 不可用时已经可以直接使用缓存里的 tesseract bundle。
  `<用户数据目录>/ocr/` 目录会由预热创建,即使最终没有下载任何文件。

本文档覆盖资产的构建方式、归档内容、发布流程与版本升级。
CI 工作流:`/.github/workflows/ocr-assets.yml`;构建脚本:
`apps/desktop/scripts/build-ocr-assets.mjs`。

## 清单与默认地址

默认清单地址定义在
`packages/agent-runtime/src/agent/attachments/ocr/config.ts` 的 `DEFAULT_OCR_MANIFEST_URL`:

```
https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v1/manifest.json
```

可经 `OCR_MANIFEST_URL` 覆盖(本地联调或灰度)。清单格式:

```json
{
  "version": "1",
  "assets": {
    "win32-x64": {
      "url": "https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v1/tesseract-win32-x64.zip",
      "sha256": "<64 hex>",
      "format": "zip",
      "bin": "tesseract.exe",
      "libDir": ".",
      "tessdataDir": "tessdata",
      "languages": ["eng", "chi_sim"]
    }
  }
}
```

关系约定:

- **Release tag = `ocr-runtime-v<version>`**,清单里的 `version` 与之相同。
- 资产 `url` 一律是 `<发布目录>/<文件名>`,发布目录即
  `https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v<version>`。
- provisioner 先精确匹配 `<platform>-<arch>`(`win32-x64`),再退回纯平台名;
  macOS 没有对应条目,因此返回「无可用资产」。
- `bin` / `libDir` / `tessdataDir` 都是**解压目录内的相对路径**。

## 归档内容

### Windows(`tesseract-win32-x64.zip`)

```
tesseract.exe
*.dll
tessdata/eng.traineddata
tessdata/chi_sim.traineddata
```

- 从 `C:\Program Files\Tesseract-OCR` 暂存(可用 `TESSERACT_INSTALL_DIR` 或
  `--prefix=<dir>` 覆盖)。
- 只复制根目录的 `*.exe` / `*.dll` 与两个 traineddata,不带安装包里的其他
  无关文件;DLL 与 exe 同级,所以清单的 `libDir` 是 `"."`(provisioner 会把
  它加入 `PATH`)。
- 用系统自带 `Compress-Archive` 打包,解压后目录结构即归档根。

`build-ocr-assets.mjs` 仍保留 macOS 构建分支,但 CI 不发布这些归档;若未来
恢复 macOS 资产,需要同时更新 spec 与本文档。

## 本地构建

Windows(在已安装 Tesseract 的机器上,默认路径 `C:\Program Files\Tesseract-OCR`):

```powershell
node apps/desktop/scripts/build-ocr-assets.mjs --platform=win32 --arch=x64 --out=dist
```

脚本会为当前平台写一个只含自身条目的 `<out>/manifest.json`。

纯函数(`assetKey` / `buildManifest`)的测试:

```bash
cd apps/desktop && npx vitest run test/ocr-assets.test.ts
```

## CI 发布

工作流 `.github/workflows/ocr-assets.yml`:

- 矩阵只有 `windows-latest`(x64)。
- **push tag `ocr-runtime-*`**:build job 成功后,release job 下载 artifact、
  生成 `manifest.json`、校验 `win32-x64` 存在,再用
  `softprops/action-gh-release@v2` 在本仓库创建/更新
  `ocr-runtime-v<version>` 预发布 Release(归档 + `manifest.json`)。
  预发布且不标记 latest,避免抢走桌面版最新版本；version 从 tag 推导
  (`ocr-runtime-v1` → `1`)。发布使用仓库自带的 `GITHUB_TOKEN`
  (`contents: write`)。
- **workflow_dispatch**:只构建并上传 Actions artifacts,**不发布**
  Release,用于验证构建或排查平台问题。

发布后验证:

```bash
curl -fsSL https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v1/manifest.json
```

## 升级资产版本

补语言、换 tesseract 版本等需要让客户端重新下载时,**`OCR_ASSET_VERSION`
是升级开关**:它参与缓存路径(`<cacheDir>/tesseract/<assetVersion>/<key>`),
同一版本的缓存命中完全离线;bump 后路径变化,已有客户端会绕过旧缓存重新
下载,无需用户手动清缓存目录。

1. 修改构建脚本/工作流后,在 `main` 上打出新 tag,例如 `ocr-runtime-v2`。
   tag push 会自动构建并发布 `ocr-runtime-v2` Release,清单里的
   `version` 与资产 URL 都指向 v2。
2. 把 `packages/agent-runtime/src/agent/attachments/ocr/config.ts` 的
   `DEFAULT_OCR_MANIFEST_URL` 改为:
   `https://github.com/DivXPro/Dream-Horse/releases/download/ocr-runtime-v2/manifest.json`
3. 同时把 `ocrConfigFromEnv` 里 `OCR_ASSET_VERSION` 的默认值从 `'1'`
   提升到 `'2'`(本地联调也可用同名 env 覆盖)。这样旧机器上
   `<cacheDir>/tesseract/1/...` 的缓存不会被继续命中,新包会落到
   `<cacheDir>/tesseract/2/...`。
4. 同步更新 `docs/desktop-release-checklist.md` 中与 OCR 相关的说明(如有)。

注意:

- **不要就地修改已发布 release 的资产**:provisioner 按
  `<assetVersion>/<key>` 缓存,同版本不同内容会造成不同用户拿到不同二进制。
  需要变更就升版本(同时 bump `OCR_ASSET_VERSION`)。
- 手动 dispatch 只上传 artifacts;要让用户可下载必须走 tag push(或手动基于
  artifacts 发布 Release,但需自行保证 manifest 已生成且 `win32-x64` 齐全)。
- build job 在归档后、上传前会解压实测(`tesseract.exe --list-langs`,带
  bundle 自己的 `TESSDATA_PREFIX` 与 `PATH`),二进制无法启动或缺语言都会
  让 job 失败,不会进入 Release。
