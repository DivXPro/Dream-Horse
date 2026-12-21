# Higgsfield Upload Tester

本地网页工具，用于验证 Higgsfield 文件上传与 `public_url` 是否可被无鉴权读取。

## 功能

- 通过 Higgsfield API 申请预签名上传地址
- 上传图片、视频或音频
- 服务端发起不带 `Authorization` 的 GET 请求
- 校验 HTTP 状态、Content-Type、下载字节数和 SHA-256
- 页面实时展示分阶段进度和原始返回

## 启动

需要 Node.js 18+。

```bash
node tools/higgsfield-upload-tester/server.mjs
```

打开：

```text
http://127.0.0.1:8787
```

如果 `8787` 已被其他本地服务占用，工具会自动尝试 `8788`、`8789` 等端口，终端会打印实际地址。也可以手动指定：

```bash
PORT=8790 node tools/higgsfield-upload-tester/server.mjs
```

在页面中填写 API Key ID 和 API Key Secret，选择文件后点击“上传并验证 public_url”。

## 使用环境变量

不想在页面里填 Key 时，可以在启动时提供：

```bash
HF_API_KEY_ID="你的_key_id" \
HF_API_KEY_SECRET="你的_key_secret" \
node tools/higgsfield-upload-tester/server.mjs
```

页面会提示“服务端已配置 Higgsfield Key”，此时 Key 输入框可以留空。

## 可选配置

```bash
PORT=8787
HOST=127.0.0.1
MAX_UPLOAD_BYTES=209715200
HF_API_BASE=https://api.higgsfield.ai
```

`HOST` 默认只监听本机回环地址，不建议改成 `0.0.0.0`，否则同一局域网内其他设备可能访问这个页面并提交测试。

## 支持的文件类型

- 图片：`image/jpeg`、`image/jpg`、`image/png`、`image/webp`、`image/gif`
- 视频：`video/mp4`
- 音频：`audio/wav`、`audio/x-wav`

## 安全说明

- API Key 只发送到本机服务，不写入磁盘，也不会返回给浏览器。
- 上传的文件会进入 Higgsfield 临时存储，并生成公网可读的 `public_url`。
- 不要用敏感素材测试。
- `public_url` 的保留时间以 Higgsfield 实际策略为准，建议上传后尽快使用。
