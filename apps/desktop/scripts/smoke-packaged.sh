#!/bin/bash
# 未签名打包产物冒烟测试(Task 6 验证):
# 解包 zip → 校验原生 OCR helper → 剥签名/隔离 quarantine → 给临时副本的 main.cjs 打探针
# (dist/main.cjs 经 asarUnpack 在 app.asar.unpacked 下,直接改)→
# 隔离 userData 启动 → 断言 /api/health 200、UI index 可达、sqlite db 建立。
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# 不带参数时使用 release/ 下唯一的 mac zip(package:mac 产物)。
if [ "$#" -ge 1 ]; then
  SRC_ZIP="$1"
else
  shopt -s nullglob
  CANDIDATES=("$SCRIPT_DIR/../release"/DreamHorse-*-mac-*.zip)
  shopt -u nullglob
  if [ "${#CANDIDATES[@]}" -ne 1 ]; then
    echo "usage: bash scripts/smoke-packaged.sh <DreamHorse-*-mac-*.zip>" >&2
    echo "found ${#CANDIDATES[@]} matching archives in apps/desktop/release (need exactly 1)" >&2
    exit 2
  fi
  SRC_ZIP="${CANDIDATES[0]}"
fi
test -f "$SRC_ZIP" || { echo "FAIL: package not found: $SRC_ZIP" >&2; exit 1; }

TEMP_ROOT="$SCRIPT_DIR/../../../.tmp"
mkdir -p "$TEMP_ROOT"
WORK="$(mktemp -d "$TEMP_ROOT/dreamloom-smoke.XXXXXX")"
APP_PID=""
cleanup() {
  if [ -n "$APP_PID" ]; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  rm -rf -- "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

ditto -x -k "$SRC_ZIP" "$WORK"
APP="$WORK/DreamHorse.app"
BIN="$APP/Contents/MacOS/DreamHorse"
MAIN_CJS="$APP/Contents/Resources/app.asar.unpacked/dist/main.cjs"

test -x "$BIN" || { echo "FAIL: binary missing"; exit 1; }
test -f "$MAIN_CJS" || { echo "FAIL: main entry not unpacked from asar"; exit 1; }

# OCR helper 必须在 app.asar.unpacked/native/ 下真实存在、可执行并能识别中文;
# 已签名构建还必须验签通过(未签名构建明确跳过)。此步必须在改 bundle/重签之前。
node "$SCRIPT_DIR/check-ocr-helper.mjs" "$APP"

# 本地令牌只经 webRequest 注入、不进日志:给临时副本注入探针才能从外部拿到 200。
node -e '
  const fs = require("fs");
  const f = process.argv[1];
  let src = fs.readFileSync(f, "utf8");
  const probe = "console.log(\"SMOKE_RUNTIME\", runtime.origin, runtime.token);";
  if (!src.includes(probe)) {
    const anchor = "mainWindow = await createMainWindow(runtime, mainWindow)";
    if (!src.includes(anchor)) throw new Error("anchor not found in bundle");
    src = src.replace(anchor, probe + anchor);
    fs.writeFileSync(f, src);
  }
' "$MAIN_CJS"

codesign --remove-signature "$APP" 2>/dev/null || true
# arm64 要求至少 ad-hoc 签名;改动了 bundle 必须重签,否则 launchd SIGKILL。
codesign --force --deep --sign - "$APP"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true

export DREAMLOOM_USER_DATA_DIR="$WORK/userdata"
# --user-data-dir 让单实例锁也落在隔离目录:同机已安装的 DreamHorse 正在运行时,
# 临时副本不会因共享默认 userData 而立刻退出(锁在 env 覆盖生效前获取)。
"$BIN" --user-data-dir="$WORK/userdata" >"$WORK/app.log" 2>&1 &
APP_PID=$!

ORIGIN=""
for i in $(seq 1 90); do
  ORIGIN=$(sed -n 's/.*SMOKE_RUNTIME \(http[^ ]*\) .*/\1/p' "$WORK/app.log" | head -1 || true)
  if [ -n "$ORIGIN" ]; then break; fi
  kill -0 $APP_PID 2>/dev/null || { echo "FAIL: app exited early"; tail -30 "$WORK/app.log"; exit 1; }
  sleep 1
done
TOKEN=$(sed -n 's/.*SMOKE_RUNTIME http[^ ]* \([^ ]*\).*/\1/p' "$WORK/app.log" | head -1)

if [ -z "$ORIGIN" ] || [ -z "$TOKEN" ]; then
  echo "FAIL: runtime never came up"; tail -30 "$WORK/app.log"; exit 1
fi

HEALTH=$(curl -sf -H "x-dreamloom-local-token: $TOKEN" "$ORIGIN/api/health")
echo "OK: /api/health → $HEALTH"

INDEX=$(curl -sf -H "x-dreamloom-local-token: $TOKEN" "$ORIGIN/" | head -c 120)
case "$INDEX" in
  *html*) echo "OK: UI index served (${INDEX:0:60}...)" ;;
  *) echo "FAIL: unexpected index payload: $INDEX"; exit 1 ;;
esac

# 无令牌必须 401(守卫生效)
CODE=$(curl -s -o /dev/null -w '%{http_code}' "$ORIGIN/api/health")
test "$CODE" = "401" && echo "OK: guard rejects tokenless request (401)"

test -f "$WORK/userdata/app.db" && echo "OK: sqlite db created at userdata dir" || { echo "FAIL: db missing"; ls "$WORK/userdata"; exit 1; }

kill $APP_PID 2>/dev/null || true
wait $APP_PID 2>/dev/null || true
APP_PID=""
echo "SMOKE PASS"
