import http from "node:http";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const DEFAULT_PORT = 8787;
const REQUESTED_PORT = Number.parseInt(process.env.PORT || String(DEFAULT_PORT), 10);
const HAS_EXPLICIT_PORT = Boolean(process.env.PORT);
const MAX_PORT_ATTEMPTS = 20;
const HOST = process.env.HOST || "127.0.0.1";
const HF_API_BASE = (process.env.HF_API_BASE || "https://api.higgsfield.ai").replace(/\/+$/, "");
const MAX_UPLOAD_BYTES = Number.parseInt(
  process.env.MAX_UPLOAD_BYTES || String(200 * 1024 * 1024),
  10,
);
const ENV_KEY_ID = process.env.HF_API_KEY_ID || "";
const ENV_KEY_SECRET = process.env.HF_API_KEY_SECRET || "";

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "video/mp4",
  "audio/wav",
  "audio/x-wav",
]);

const EXT_TYPES = new Map([
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".png", "image/png"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
  [".mp4", "video/mp4"],
  [".wav", "audio/wav"],
]);

const STATIC_FILES = new Map([
  ["/", ["index.html", "text/html; charset=utf-8"]],
  ["/index.html", ["index.html", "text/html; charset=utf-8"]],
  ["/app.js", ["app.js", "text/javascript; charset=utf-8"]],
  ["/styles.css", ["styles.css", "text/css; charset=utf-8"]],
]);

const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

function sendJson(res, status, payload) {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8") {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    "Content-Type": contentType,
  });
  res.end(body);
}

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error);
}

function truncate(value, max = 1200) {
  const text = String(value || "");
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function resolveContentType(fileName, rawType) {
  const headerType = String(rawType || "")
    .split(";")[0]
    .trim()
    .toLowerCase();

  if (ALLOWED_TYPES.has(headerType)) return headerType;

  const inferred = EXT_TYPES.get(path.extname(String(fileName || "")).toLowerCase());
  return inferred || null;
}

async function readBody(req, limit) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) {
      const error = new Error("FILE_TOO_LARGE");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

async function handleTest(req, res) {
  const contentLength = Number(req.headers["content-length"] || 0);
  if (contentLength > MAX_UPLOAD_BYTES) {
    sendJson(res, 413, {
      error: `文件超过上限 ${MAX_UPLOAD_BYTES} 字节`,
    });
    return;
  }

  let file;
  try {
    file = await readBody(req, MAX_UPLOAD_BYTES);
  } catch (error) {
    if (error.statusCode === 413) {
      sendJson(res, 413, { error: `文件超过上限 ${MAX_UPLOAD_BYTES} 字节` });
      return;
    }
    sendJson(res, 400, { error: `读取上传内容失败：${errorMessage(error)}` });
    return;
  }

  if (file.length === 0) {
    sendJson(res, 400, { error: "没有收到文件内容" });
    return;
  }

  const keyId = String(req.headers["x-hf-key-id"] || "").trim() || ENV_KEY_ID;
  const keySecret =
    String(req.headers["x-hf-key-secret"] || "").trim() || ENV_KEY_SECRET;

  if (!keyId || !keySecret) {
    sendJson(res, 400, {
      error: "缺少 API Key ID 或 Secret；也可以由服务端环境变量提供",
    });
    return;
  }

  let fileName = "upload.bin";
  const encodedFileName = req.headers["x-file-name"];
  if (typeof encodedFileName === "string" && encodedFileName) {
    try {
      fileName = decodeURIComponent(encodedFileName);
    } catch {
      fileName = encodedFileName;
    }
  }

  const contentType = resolveContentType(fileName, req.headers["content-type"]);
  if (!contentType) {
    sendJson(res, 415, {
      error: "不支持的文件类型；支持 JPEG/PNG/WebP/GIF、MP4、WAV",
    });
    return;
  }

  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "X-Accel-Buffering": "no",
  });

  const startedAt = performance.now();
  const steps = [];

  const emit = (payload) => {
    res.write(`${JSON.stringify(payload)}\n`);
  };

  const startStep = (id, label) => {
    const step = {
      id,
      label,
      status: "running",
      startedAt: performance.now(),
    };
    steps.push(step);
    emit({ type: "stage", id, label, status: "running" });
    return step;
  };

  const finishStep = (id, detail) => {
    const step = steps.find((item) => item.id === id);
    if (!step) return;
    step.status = "done";
    step.ms = Math.round(performance.now() - step.startedAt);
    step.detail = detail;
    emit({
      type: "stage",
      id,
      label: step.label,
      status: "done",
      ms: step.ms,
      detail,
    });
  };

  const failStep = (id, detail) => {
    const step = steps.find((item) => item.id === id);
    if (!step) return;
    step.status = "error";
    step.ms = Math.round(performance.now() - step.startedAt);
    step.detail = detail;
    emit({
      type: "stage",
      id,
      label: step.label,
      status: "error",
      ms: step.ms,
      detail,
    });
  };

  try {
    startStep("create_upload_url", "申请预签名上传地址");

    const createResponse = await fetch(`${HF_API_BASE}/files/generate-upload-url`, {
      method: "POST",
      headers: {
        Authorization: `Key ${keyId}:${keySecret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content_type: contentType }),
    });

    const createBody = await createResponse.text();
    if (!createResponse.ok) {
      failStep("create_upload_url", `HTTP ${createResponse.status}`);
      throw new Error(
        `申请上传地址失败：HTTP ${createResponse.status} ${truncate(createBody)}`,
      );
    }

    let upload;
    try {
      upload = JSON.parse(createBody);
    } catch {
      failStep("create_upload_url", "返回内容不是 JSON");
      throw new Error("申请上传地址失败：返回内容不是 JSON");
    }

    if (!upload.upload_url || !upload.public_url || !upload.upload_headers) {
      failStep("create_upload_url", "返回字段不完整");
      throw new Error("申请上传地址失败：返回字段不完整");
    }

    finishStep("create_upload_url", {
      status: createResponse.status,
      expiresIn: "1 hour",
    });

    startStep("upload", "上传文件到 Higgsfield");

    const putResponse = await fetch(upload.upload_url, {
      method: "PUT",
      headers: upload.upload_headers,
      body: file,
    });

    const putBody = await putResponse.text();
    if (!putResponse.ok) {
      failStep("upload", `HTTP ${putResponse.status}`);
      throw new Error(
        `上传失败：HTTP ${putResponse.status} ${truncate(putBody)}`,
      );
    }

    finishStep("upload", {
      status: putResponse.status,
      bytes: file.length,
    });

    emit({ type: "public_url", public_url: upload.public_url });
    startStep("download", "无鉴权下载 public_url");

    const getResponse = await fetch(upload.public_url, {
      method: "GET",
      headers: {
        Accept: "*/*",
      },
    });

    const downloaded = Buffer.from(await getResponse.arrayBuffer());
    const downloadedContentType = getResponse.headers.get("content-type");

    finishStep("download", {
      status: getResponse.status,
      contentType: downloadedContentType,
      bytes: downloaded.length,
    });

    startStep("verify", "校验状态与 SHA-256");

    const sourceHash = sha256(file);
    const downloadedHash = sha256(downloaded);
    const hashesMatch = sourceHash === downloadedHash;
    const publiclyReadable = getResponse.status === 200 && hashesMatch;

    finishStep("verify", {
      hashesMatch,
      publiclyReadable,
    });

    const publicSteps = steps.map(({ startedAt, ...step }) => step);

    emit({
      type: "result",
      ok: publiclyReadable,
      public_url: upload.public_url,
      source: {
        name: fileName,
        contentType,
        bytes: file.length,
        sha256: sourceHash,
      },
      downloaded: {
        status: getResponse.status,
        contentType: downloadedContentType,
        bytes: downloaded.length,
        sha256: downloadedHash,
      },
      hashesMatch,
      publiclyReadable,
      totalMs: Math.round(performance.now() - startedAt),
      steps: publicSteps,
    });

    res.end();
  } catch (error) {
    const pendingStep = steps.find((step) => step.status === "running");
    if (pendingStep) {
      failStep(pendingStep.id, truncate(errorMessage(error), 500));
    }

    emit({
      type: "error",
      error: errorMessage(error),
      steps: steps.map(({ startedAt, ...step }) => step),
    });
    res.end();
  }
}

async function handleRequest(req, res) {
  const requestUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const pathname = requestUrl.pathname;

  if (pathname === "/api/config" && req.method === "GET") {
    sendJson(res, 200, {
      hasServerKey: Boolean(ENV_KEY_ID && ENV_KEY_SECRET),
      maxUploadBytes: MAX_UPLOAD_BYTES,
      allowedTypes: Array.from(ALLOWED_TYPES),
    });
    return;
  }

  if (pathname === "/api/test" && req.method === "POST") {
    await handleTest(req, res);
    return;
  }

  if (pathname.startsWith("/api/")) {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  const staticFile = STATIC_FILES.get(pathname);
  if (!staticFile || req.method !== "GET") {
    sendText(res, 404, "Not found");
    return;
  }

  const [fileName, contentType] = staticFile;
  try {
    const file = await readFile(path.join(PUBLIC_DIR, fileName));
    sendText(res, 200, file, contentType);
  } catch {
    sendText(res, 404, "Not found");
  }
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    if (!res.headersSent) {
      sendJson(res, 500, { error: errorMessage(error) });
      return;
    }
    res.end();
  });
});

let activePort = REQUESTED_PORT;
let portAttempts = 0;

server.on("listening", () => {
  const address = server.address();
  const actualPort =
    address && typeof address === "object" ? address.port : activePort;
  const displayHost = HOST === "0.0.0.0" ? "127.0.0.1" : HOST;

  console.log(`Higgsfield upload tester: http://${displayHost}:${actualPort}`);
  console.log(`Max upload size: ${MAX_UPLOAD_BYTES} bytes`);
  if (ENV_KEY_ID && ENV_KEY_SECRET) {
    console.log("Server-side Higgsfield credentials: configured");
  }
});

server.on("error", (error) => {
  if (
    error.code === "EADDRINUSE" &&
    !HAS_EXPLICIT_PORT &&
    portAttempts < MAX_PORT_ATTEMPTS
  ) {
    portAttempts += 1;
    activePort = REQUESTED_PORT + portAttempts;
    console.warn(`Port ${activePort - 1} is in use, trying ${activePort}...`);
    server.listen(activePort, HOST);
    return;
  }

  if (error.code === "EADDRINUSE") {
    console.error(`Port ${activePort} is already in use. Set PORT to another port.`);
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
});

server.listen(activePort, HOST);
