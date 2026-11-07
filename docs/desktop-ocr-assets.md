# 桌面端 OCR 运行时资产

桌面安装包**不捆绑** tesseract。用户开启 `OCR_AUTO_INSTALL=1` 后,server 端
provisioner(`apps/server/src/agent/attachments/ocr/provision.ts`)按
`<platform>-<arch>` 从 GitHub Release 下载对应平台的原生 tesseract 归档,校验
sha256 后解压到 `<dataDir>/ocr/tesseract/<version>/<key>/`。

本文档覆盖资产的构建方式、归档内容、发布流程与版本升级。
CI 工作流:`/.github/workflows/ocr-assets.yml`;构建脚本:
`apps/desktop/scripts/build-ocr-assets.mjs`。

## 清单与默认地址

默认清单地址定义在
`apps/server/src/agent/attachments/ocr/config.ts` 的 `DEFAULT_OCR_MANIFEST_URL`:

```
https://github.com/DivXPro/Dream-Loom/releases/download/ocr-runtime-v1/manifest.json
```

可经 `OCR_MANIFEST_URL` 覆盖(本地联调或灰度)。清单格式:

```json
{
  "version": "1",
  "assets": {
    "darwin-arm64": {
      "url": "https://github.com/DivXPro/Dream-Loom/releases/download/ocr-runtime-v1/tesseract-darwin-arm64.tar.gz",
      "sha256": "<64 hex>",
      "format": "tar.gz",
      "bin": "bin/tesseract",
      "libDir": "lib",
      "tessdataDir": "share/tessdata",
      "languages": ["eng", "chi_sim"]
    },
    "darwin-x64": { "...": "同上,归档为 tesseract-darwin-x64.tar.gz" },
    "win32-x64": {
      "url": "https://github.com/DivXPro/Dream-Loom/releases/download/ocr-runtime-v1/tesseract-win32-x64.zip",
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
  `https://github.com/DivXPro/Dream-Loom/releases/download/ocr-runtime-v<version>`。
- provisioner 先精确匹配 `<platform>-<arch>`(`darwin-arm64` / `darwin-x64` /
  `win32-x64`),再退回纯平台名,所以三个键必须齐全。
- `bin` / `libDir` / `tessdataDir` 都是**解压目录内的相对路径**。

## 归档内容

### macOS(`tesseract-darwin-<arch>.tar.gz`)

```
bin/tesseract
lib/*.dylib
share/tessdata/eng.traineddata
share/tessdata/chi_sim.traineddata
```

- 从 `brew --prefix tesseract` 定位 Homebrew 安装。
- 递归解析 `otool -L`(含传递依赖)收集 Homebrew dylib;`/usr/lib` 与
  `/System` 下的系统库不复制。
- 所有加载路径重写为 `@loader_path/../lib/<name>`,dylib 的 install name
  同步改写,因此解压到任意目录都能运行;修改后重新做 ad-hoc `codesign`(arm64
  必需)。
- 只带 `eng` 与 `chi_sim` 两个 traineddata;需要更多语言时同时改
  `build-ocr-assets.mjs` 的 `OCR_LANGUAGES`、provisioner 的期望与清单。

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

## 本地构建

macOS(需 `brew install tesseract tesseract-lang`,以拿到 chi_sim):

```bash
node apps/desktop/scripts/build-ocr-assets.mjs \
  --platform=darwin --arch=arm64 --out=/tmp/ocr-assets

# 检查产物布局
tar tzf /tmp/ocr-assets/tesseract-darwin-arm64.tar.gz
cat /tmp/ocr-assets/manifest.json
```

Windows(在已安装 Tesseract 的机器上,默认路径 `C:\Program Files\Tesseract-OCR`):

```powershell
node apps/desktop/scripts/build-ocr-assets.mjs --platform=win32 --arch=x64 --out=dist
```

脚本会为当前平台写一个只含自身条目的 `<out>/manifest.json`;CI 的 release job
用 `--merge=<dir> --out=<dir>` 读取各子目录的 `manifest.json` 片段并合并。

本地可直接验证 macOS 产物(不依赖系统 tesseract):

```bash
tar xzf /tmp/ocr-assets/tesseract-darwin-arm64.tar.gz -C /tmp/ocr-extract
TESSDATA_PREFIX=/tmp/ocr-extract/share/tessdata /tmp/ocr-extract/bin/tesseract --list-langs
```

纯函数(`assetKey` / `buildManifest`)的测试:

```bash
cd apps/desktop && npx vitest run test/ocr-assets.test.ts
```

## CI 发布

工作流 `.github/workflows/ocr-assets.yml`:

- 矩阵:`macos-14`(arm64)、`macos-15-intel`(x64)、`windows-latest`(x64)。
- **push tag `ocr-runtime-*`**:三个 build job 成功后,release job 下载全部
  artifacts、合并 `manifest.json`、校验三个平台键齐全,再用
  `softprops/action-gh-release@v2` 创建/更新 `ocr-runtime-v<version>`
  Release(三个归档 + `manifest.json`)。version 从 tag 推导
  (`ocr-runtime-v1` → `1`)。
- **workflow_dispatch**:只构建并上传 Actions artifacts,**不发布**
  Release,用于验证构建或排查平台问题。

发布后验证:

```bash
curl -fsSL https://github.com/DivXPro/Dream-Loom/releases/download/ocr-runtime-v1/manifest.json
```

## 升级资产版本

补语言、换 tesseract 版本等需要让客户端重新下载时:

1. 修改构建脚本/工作流后,在 `main` 上打出新 tag,例如 `ocr-runtime-v2`。
   tag push 会自动构建三平台并发布 `ocr-runtime-v2` Release,清单里的
   `version` 与资产 URL 都指向 v2。
2. 把 `apps/server/src/agent/attachments/ocr/config.ts` 的
   `DEFAULT_OCR_MANIFEST_URL` 改为:
   `https://github.com/DivXPro/Dream-Loom/releases/download/ocr-runtime-v2/manifest.json`
3. 同步更新 `docs/desktop-release-checklist.md` 中与 OCR 相关的说明(如有)。

注意:

- **不要就地修改已发布 release 的资产**:provisioner 按目录
  `<version>/<key>` 缓存,同版本不同内容会造成不同用户拿到不同二进制。需要
  变更就升版本。
- 手动 dispatch 只上传 artifacts;要让用户可下载必须走 tag push(或手动基于
  artifacts 发布 Release,但需自行保证 manifest 已合并且三个平台齐全)。
- 每个 build job 在归档后、上传前会解压实测(`bin/tesseract --list-langs` /
  `tesseract.exe --list-langs`,带 bundle 自己的 `TESSDATA_PREFIX` 与库路径),
  二进制无法启动、缺 dylib 或缺语言都会让 job 失败,不会进入 Release。
- `macos-15-intel` 是 GitHub 当前支持的 Intel(x86_64)macOS runner(原
  `macos-13` 已于 2025-12-04 退役)。当前脚本依赖本机 `brew` / `otool`,不支持
  交叉构建;若该 runner 下线,需要另找原生 x64 macOS runner。
