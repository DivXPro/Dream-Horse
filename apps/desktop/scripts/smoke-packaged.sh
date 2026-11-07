#!/bin/bash
# 未签名打包产物冒烟测试(Task 6 验证):
# 解包 zip → 剥签名/隔离 quarantine → 给临时副本的 main.cjs 打探针
# (dist/main.cjs 经 asarUnpack 在 app.asar.unpacked 下,直接改)→
# 隔离 userData 启动 → 断言 /api/health 200、UI index 可达、sqlite db 建立。
set -euo pipefail

SRC_ZIP="$1"
WORK="$(mktemp -d /tmp/dreamloom-smoke.XXXXXX)"
trap 'pkill -f "$WORK/DreamLoom.app/Contents/MacOS" 2>/dev/null || true; rm -rf "$WORK"' EXIT

ditto -x -k "$SRC_ZIP" "$WORK"
APP="$WORK/DreamLoom.app"
BIN="$APP/Contents/MacOS/DreamLoom"
MAIN_CJS="$APP/Contents/Resources/app.asar.unpacked/dist/main.cjs"

test -x "$BIN" || { echo "FAIL: binary missing"; exit 1; }
test -f "$MAIN_CJS" || { echo "FAIL: main entry not unpacked from asar"; exit 1; }

# 本地令牌只经 webRequest 注入、不进日志:给临时副本注入探针才能从外部拿到 200。
node -e '
  const fs = require("fs");
  const f = process.argv[1];
  let src = fs.readFileSync(f, "utf8");
  const probe = "console.log(\"SMOKE_RUNTIME\", runtime.origin, runtime.token);";
  if (!src.includes(probe)) {
    const anchor = "mainWindow = await createMainWindow(runtime)";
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
"$BIN" >"$WORK/app.log" 2>&1 &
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
echo "SMOKE PASS"
