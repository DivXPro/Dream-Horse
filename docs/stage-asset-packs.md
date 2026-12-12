# 摄影棚模型、姿势与动作素材包

在插件菜单选择「摄影棚素材包」，或在全局摄影棚素材库中选择模型、姿势或动作，再打开「素材包」。模型与动作按分类下载，姿势按整包下载。素材安装到全局摄影棚素材库，现有和新建剧目都可以使用。服务端校验下载内容，场景、后台 Agent 和导出渲染使用相同的素材读取接口。

在全局摄影棚素材库选择项目后，可用「导入文件」将模型或动作（GLB、glTF、FBX）及姿势（.pose.json、带骨架的 GLB）存入项目。glTF 的外部贴图与二进制文件需要一起选择。每次只导入当前分类。编辑器保存的模型和姿势与本地导入的素材共用项目库。动作预览支持调整播放速度后另存为项目副本。项目素材需主动发布才会成为全局快照。

## 目录和发布产物

服务端默认读取 GitHub 仓库 `DivXPro/dreamhorse-stage-assets` 的 `main/catalog.json`。环境变量 `STAGE_ASSET_REGISTRY_REPO` 可指定另一个 `owner/repository`。仓库尚未发布时，打开素材目录会显示加载失败，已经安装的素材仍可使用。服务端缓存最近一次有效目录五分钟并持久化到对象存储，刷新按钮重新获取目录。离线时可查看上次成功获取的目录和已安装状态。

目录采用版本化素材库和独立下载的子分类：

```json
{
  "schemaVersion": 1,
  "packs": [{
    "id": "example-poses",
    "version": "1.0.0",
    "name": "示例姿势",
    "kind": "pose",
    "categories": [{
      "id": "sitting",
      "name": "坐姿",
      "asset": "sitting.json.gz",
      "sha256": "压缩文件的 64 位小写 SHA-256",
      "size": 1234,
      "count": 1
    }]
  }]
}
```

每个素材库版本使用 GitHub Release tag `<id>-v<version>`。子分类的 `asset` 是该 Release 的附件名称，`size` 是压缩字节数，`count` 是条目数。同一版本的分类清单、摘要和大小不可更改，新增或修改分类须发布新版本。每个分类附件是 gzip 压缩的 UTF-8 JSON：

素材库可通过仓库 `main/previews.json` 单独提供详情页图片，不修改 `catalog.json`，兼容旧客户端：

```json
{
  "schemaVersion": 1,
  "packs": [{ "id": "example-poses", "version": "1.0.0", "images": ["preview-sitting.webp"] }]
}
```

每个版本最多 8 张，支持 PNG、JPEG 和 WebP。将图片放在素材仓库的 `previews/<id>-v<version>/` 目录，清单只填写文件名（不能包含路径）；推荐使用适当压缩的横向截图。图片由客户端在线加载，未安装素材包也能展示；未提供图片或图片加载失败时不影响查看和安装素材。发布时请使用素材的真实截图，并确认图片及其中内容的使用许可。

```json
{
  "schemaVersion": 1,
  "entries": [{
    "id": "sit",
    "kind": "pose",
    "name": "坐姿",
    "rig": "rig-example",
    "bones": {
      "mixamorigHips": { "rotation": [0, 0, 0, 1] }
    },
    "thumbnail": "thumbnails/sit.png"
  }],
  "files": {
    "thumbnails/sit.png": "<标准 base64 编码的文件>"
  }
}
```

素材库、分类和条目均可提供 `nameI18n: { "en": "Standing", "zh-CN": "站立" }`。
界面使用当前语言显示名称，非中文语言和缺少中文翻译时回退英文；旧包没有该字段时继续使用 `name`。
手部条目的名称保留 ` · 左手`、` · 右手` 或对应英文后缀，用于区分左右手。

模型包使用 `kind: "model"`。每个模型条目须提供 `id`、`name`、`rig`（无骨架时为 `static`）、`boneCount`、`vertexCount` 和 `file`。文件路径对应 `files` 中的内嵌 GLB 2.0，须包含网格，缓冲区和贴图不能引用外部文件。可提供 `thumbnail` 和 Camera Studio 的 16 位小写十六进制 `contentHash` 用于与内置模型去重。缺少缩略图时，列表按需渲染模型。

动作条目使用 `kind: "animation"`、`file` 和以秒为单位的 `duration`，`file` 指向 `files` 中的 GLB 文件。姿势和动作的 `thumbnail` 都可省略。姿势骨骼可包含 `rotation` 四元数和 `position` 三维坐标。`rig` 须与目标角色的 Camera Studio 骨架 ID 一致。素材包只承载数据，主程序不会执行包内代码。

### 姿势坐标信息

新姿势可在条目中附带 `coordinateSystem`，记录来源角色的静止骨架。应用时以来源和目标骨架的静止方向计算旋转，并保持仅修改 `bones` 中声明的通道。骨骼名称和最近的骨骼父级必须一致，静止骨架应包含这些骨骼及其骨骼祖先。

```json
{
  "version": 1,
  "space": "skeleton",
  "bones": {
    "mixamorigHips": {
      "parent": null,
      "rotation": [0, 0, 0, 1],
      "position": [0, 0, 0],
      "parentRotation": [0, 0, 0, 1]
    }
  }
}
```

`rotation` 和 `position` 是该骨骼在静止姿态下相对于直接父节点的局部变换，`parentRotation` 是直接父节点相对于角色放置坐标系的静止四元数，四元数顺序为 x、y、z、w。`parent` 是最近的骨骼祖先名称，根骨骼为 `null`。保存当前角色姿势时由 Camera Studio 记录这些信息。缺少该字段的旧姿势保持原有局部骨骼语义。由历史内置姿势生成的素材带有 `{ "version": 1, "space": "legacy-y-bot" }`，保留原有的髋骨坐标修正。

在摄影棚中右键角色，选择「改变姿势」，可从姿势库的「导入文件」导入 GLB。含动画时读取第一个动画片段的起始姿态，只保存该片段声明的骨骼位置和旋转通道；没有动画时读取文件中的当前骨骼姿态。纯动画 GLB 的节点名称须与当前选中角色的骨骼匹配，导入时使用该角色的骨架族。存在蒙皮绑定矩阵时会记录来源静止骨架，用于骨架坐标转换；缺少绑定姿态信息时沿用局部骨骼坐标。

**DreamHorse Pose** 分类使用 `kind: "pose"` 和 `file` 指向 `files` 中的纯骨架 GLB。GLB 的 glTF 节点包含预览用层级和局部变换。只有节点 `extras.poseChannels` 列出的 `rotation` 或 `translation` 会作为姿势通道安装。条目继续携带 `rig` 和可选 `coordinateSystem`，安装时解析为摄影棚现有姿势数据。早期使用内联 `bones` 的分类仍可安装。这些纯节点文件通过素材包入口安装。

安装使用仓库、素材包、版本、分类和压缩包摘要形成的稳定标识。校验失败或写入失败时，未完成的分类对素材列表不可见，可重新下载。已完成的版本继续保留，因此新版本不会覆盖已有场景所用的条目。已安装的分类条目只读，场景发布会沿用现有依赖复制机制。

## 准备现有素材

以下命令从当前安装的 Camera Studio 依赖读取清单与资产，生成 `studio-models` 模型库、`mixamo` 动作库和 `general-poses` 通用姿势库。模型按原包名分组，跳过已停用的 X Bot 和 Y Bot。动作分类使用原清单中的 pack 名称，姿势分类使用原素材来源及分类。输出目录必须不存在：

```bash
node scripts/with-temp-dir.mjs node scripts/prepare-stage-asset-packs.mjs \
  --out .tmp/stage-packs --version 1.0.0
```

产物包括 `catalog.json` 和 `releases/<id>-v<version>/<category>.json.gz`。准备其他版本时传入新的 `--version`。此命令只生成本地文件，不创建仓库或上传素材。发布前应核对每类素材的使用和再分发许可。

生成两个插件时传入 `--poses all`。同一个 `catalog.json` 包含 DreamHorse Pose 和 DreamHorse Hand，分别通过独立 Release 发布分类附件。DreamHorse Pose 包含身体姿势，完整姿势可以包含手指通道。DreamHorse Hand 包含仅控制手指的姿势，可单独下载。

```bash
node scripts/with-temp-dir.mjs node scripts/prepare-stage-asset-packs.mjs \
  --out .tmp/dreamhorse-pose-release --version 1.1.0 --poses all
```

生成时可传入 `--thumbnail-dir <目录>`，以姿势 key 命名的 PNG 文件将作为缺少原有图片的姿势缩略图；已有手势缩略图优先使用原图。左右手放松姿势的缩略图随打包脚本保存在 `scripts/stage-asset-thumbnails/`，两个姿势也包含在完整手势包的基础分类中。

`--poses foundation` 只生成项目自制的基础姿势与左右手放松姿势。`--poses all` 包含第三方来源的 DPL 和 QBX 姿势，发布时应核对其再分发许可。

DreamLoom 通过插件提供姿势。升级后，原先按剧目安装的素材会纳入全局库，并保留旧场景引用的素材 ID。旧场景使用的 `seed-pose-*` 引用可从全局库中已安装的姿势分类解析。

## 验证

```bash
node scripts/with-temp-dir.mjs node --test scripts/prepare-stage-asset-packs.test.mjs
cd apps/server
node ../../scripts/with-temp-dir.mjs vitest run test/stage-pack-manifest.test.ts test/stage-packs.test.ts
```
