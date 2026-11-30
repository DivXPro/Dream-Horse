const form = document.querySelector("#test-form");
const keyIdInput = document.querySelector("#key-id");
const keySecretInput = document.querySelector("#key-secret");
const toggleSecretButton = document.querySelector("#toggle-secret");
const fileInput = document.querySelector("#file");
const dropzone = document.querySelector("#dropzone");
const fileInfo = document.querySelector("#file-info");
const fileName = document.querySelector("#file-name");
const fileSize = document.querySelector("#file-size");
const formError = document.querySelector("#form-error");
const submitButton = document.querySelector("#submit");
const resetButton = document.querySelector("#reset");
const serverKeyHint = document.querySelector("#server-key-hint");
const maxSize = document.querySelector("#max-size");
const progressCard = document.querySelector("#progress-card");
const progressBadge = document.querySelector("#progress-badge");
const stepsList = document.querySelector("#steps");
const resultCard = document.querySelector("#result-card");
const resultSummary = document.querySelector("#result-summary");
const resultBadge = document.querySelector("#result-badge");
const metricStatus = document.querySelector("#metric-status");
const metricType = document.querySelector("#metric-type");
const metricBytes = document.querySelector("#metric-bytes");
const metricHash = document.querySelector("#metric-hash");
const metricTime = document.querySelector("#metric-time");
const publicUrlInput = document.querySelector("#public-url");
const copyUrlButton = document.querySelector("#copy-url");
const openUrlLink = document.querySelector("#open-url");
const rawResult = document.querySelector("#raw-result");

const state = {
  file: null,
  config: {
    hasServerKey: false,
    maxUploadBytes: 200 * 1024 * 1024,
  },
  stepElements: new Map(),
  publicUrl: "",
};

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function setFormError(message) {
  formError.textContent = message;
  formError.hidden = !message;
}

function setFile(file) {
  if (!file) {
    state.file = null;
    fileInfo.hidden = true;
    fileName.textContent = "";
    fileSize.textContent = "";
    return;
  }

  if (file.size > state.config.maxUploadBytes) {
    state.file = null;
    fileInfo.hidden = true;
    fileName.textContent = "";
    fileSize.textContent = "";
    setFormError(
      `文件是 ${formatBytes(file.size)}，超过上限 ${formatBytes(state.config.maxUploadBytes)}。`,
    );
    fileInput.value = "";
    return;
  }

  state.file = file;
  fileName.textContent = file.name;
  fileSize.textContent = `${formatBytes(file.size)} · ${file.type || "未知类型"}`;
  fileInfo.hidden = false;
  setFormError("");
}

function clearResults() {
  state.stepElements.clear();
  state.publicUrl = "";
  stepsList.replaceChildren();
  progressCard.hidden = true;
  resultCard.hidden = true;
  progressBadge.textContent = "运行中";
  progressBadge.className = "badge progress-badge";
  resultBadge.textContent = "—";
  resultBadge.className = "badge";
  rawResult.textContent = "";
  publicUrlInput.value = "";
}

function resetAll() {
  form.reset();
  setFile(null);
  clearResults();
  setFormError("");
  keySecretInput.type = "password";
  toggleSecretButton.textContent = "显示";
}

function upsertStep(event) {
  let step = state.stepElements.get(event.id);

  if (!step) {
    const item = document.createElement("li");
    item.className = "step";
    item.dataset.stepId = event.id;

    const icon = document.createElement("span");
    icon.className = "step-icon";
    icon.textContent = "•";

    const main = document.createElement("div");
    main.className = "step-main";

    const label = document.createElement("div");
    label.className = "step-label";
    label.textContent = event.label;

    const detail = document.createElement("div");
    detail.className = "step-detail";

    main.append(label, detail);

    const time = document.createElement("span");
    time.className = "step-time";

    item.append(icon, main, time);
    stepsList.append(item);

    step = { item, icon, detail, time };
    state.stepElements.set(event.id, step);
  }

  step.item.className = `step ${event.status}`;
  step.icon.textContent =
    event.status === "done" ? "✓" : event.status === "error" ? "!" : "•";
  step.time.textContent =
    typeof event.ms === "number" ? `${event.ms} ms` : event.status === "running" ? "…" : "";
  step.detail.textContent = event.detail
    ? typeof event.detail === "string"
      ? event.detail
      : JSON.stringify(event.detail)
    : "";
}

function setMetric(element, value, status) {
  element.textContent = value;
  element.className = status || "";
}

function showResult(result) {
  resultCard.hidden = false;

  if (result.ok) {
    resultBadge.textContent = "PASS";
    resultBadge.className = "badge pass";
    resultSummary.textContent = "public_url 无鉴权可读，且下载内容与源文件一致。";
  } else {
    resultBadge.textContent = "FAIL";
    resultBadge.className = "badge fail";
    resultSummary.textContent =
      "public_url 未通过校验：检查 HTTP 状态、链接有效期或文件类型。";
  }

  setMetric(
    metricStatus,
    String(result.downloaded.status),
    result.downloaded.status === 200 ? "pass" : "fail",
  );
  setMetric(metricType, result.downloaded.contentType || "—");
  setMetric(metricBytes, formatBytes(result.downloaded.bytes));
  setMetric(metricHash, result.hashesMatch ? "MATCH" : "MISMATCH", result.hashesMatch ? "pass" : "fail");
  setMetric(metricTime, `${result.totalMs} ms`);

  state.publicUrl = result.public_url || "";
  publicUrlInput.value = state.publicUrl;
  openUrlLink.href = state.publicUrl || "#";
  rawResult.textContent = JSON.stringify(result, null, 2);
}

function showStreamError(message, steps = []) {
  progressCard.hidden = false;
  progressBadge.textContent = "失败";
  progressBadge.className = "badge fail";
  resultCard.hidden = true;

  for (const step of steps) {
    if (step.status) upsertStep(step);
  }

  setFormError(message);
}

function consumeLine(line) {
  if (!line.trim()) return;

  let event;
  try {
    event = JSON.parse(line);
  } catch {
    return;
  }

  if (event.type === "stage") {
    progressCard.hidden = false;
    upsertStep(event);
    return;
  }

  if (event.type === "public_url") {
    state.publicUrl = event.public_url;
    return;
  }

  if (event.type === "result") {
    progressCard.hidden = false;
    progressBadge.textContent = "完成";
    progressBadge.className = "badge pass";
    showResult(event);
    return;
  }

  if (event.type === "error") {
    showStreamError(event.error || "测试失败", event.steps || []);
  }
}

async function runTest(event) {
  event.preventDefault();
  setFormError("");

  if (!state.file) {
    setFormError("请先选择一个图片或视频文件。");
    return;
  }

  const keyId = keyIdInput.value.trim();
  const keySecret = keySecretInput.value.trim();

  if ((!keyId || !keySecret) && !state.config.hasServerKey) {
    setFormError("请填写 API Key ID 和 Secret，或由服务端环境变量提供。");
    return;
  }

  if ((keyId && !keySecret) || (!keyId && keySecret)) {
    setFormError("API Key ID 和 Secret 需要同时填写。");
    return;
  }

  clearResults();
  progressCard.hidden = false;
  progressBadge.textContent = "运行中";
  progressBadge.className = "badge running";
  submitButton.disabled = true;

  const headers = {
    "X-File-Name": encodeURIComponent(state.file.name),
  };

  if (state.file.type) headers["Content-Type"] = state.file.type;
  if (keyId) headers["X-HF-Key-Id"] = keyId;
  if (keySecret) headers["X-HF-Key-Secret"] = keySecret;

  try {
    const response = await fetch("/api/test", {
      method: "POST",
      headers,
      body: state.file,
    });

    if (!response.ok) {
      const text = await response.text();
      let message = text;
      try {
        const parsed = JSON.parse(text);
        message = parsed.error || text;
      } catch {
        message = text;
      }
      throw new Error(message || `HTTP ${response.status}`);
    }

    if (!response.body) {
      throw new Error("浏览器不支持流式响应");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      let newlineIndex = buffer.indexOf("\n");
      while (newlineIndex !== -1) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        consumeLine(line);
        newlineIndex = buffer.indexOf("\n");
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) consumeLine(buffer);
  } catch (error) {
    showStreamError(error instanceof Error ? error.message : String(error));
  } finally {
    submitButton.disabled = false;
  }
}

dropzone.addEventListener("dragover", (event) => {
  event.preventDefault();
  dropzone.classList.add("dragging");
});

dropzone.addEventListener("dragleave", () => {
  dropzone.classList.remove("dragging");
});

dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.classList.remove("dragging");
  const file = event.dataTransfer?.files?.[0];
  if (file) {
    setFile(file);
  }
});

fileInput.addEventListener("change", () => {
  setFile(fileInput.files?.[0] || null);
});

toggleSecretButton.addEventListener("click", () => {
  const isPassword = keySecretInput.type === "password";
  keySecretInput.type = isPassword ? "text" : "password";
  toggleSecretButton.textContent = isPassword ? "隐藏" : "显示";
});

copyUrlButton.addEventListener("click", async () => {
  if (!state.publicUrl) return;
  try {
    await navigator.clipboard.writeText(state.publicUrl);
    copyUrlButton.textContent = "已复制";
    setTimeout(() => {
      copyUrlButton.textContent = "复制";
    }, 1200);
  } catch {
    publicUrlInput.select();
    document.execCommand("copy");
  }
});

form.addEventListener("submit", runTest);
resetButton.addEventListener("click", resetAll);

fetch("/api/config")
  .then((response) => response.json())
  .then((config) => {
    state.config = {
      ...state.config,
      ...config,
    };

    serverKeyHint.hidden = !config.hasServerKey;
    maxSize.textContent = `单文件上限 ${formatBytes(config.maxUploadBytes)}`;
  })
  .catch(() => {
    maxSize.textContent = "";
  });
