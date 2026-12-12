#!/bin/sh
set -eu
package=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
preview_url=${1:-http://127.0.0.1:4173/}
models=${2:-"$package/../../apps/web/public/mannequins"}
models=$(CDPATH='' cd -- "$models" && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
base=https://raw.githubusercontent.com/nanojin/ue-thirdperson/a2c5352b9def08186f83ae7b6cc805df06abd000/Content/Characters/Mannequins/Animations
for asset in Manny/MM_Walk_Fwd Manny/MM_Run_Fwd Manny/MM_Jump Manny/MM_Fall_Loop Manny/MM_Land Manny/MM_Idle Manny/MM_Walk_InPlace Quinn/MF_Walk_Fwd Quinn/MF_Run_Fwd Quinn/MF_Idle; do
  curl -fsSL --retry 2 "$base/$asset.uasset" -o "$WORK/${asset##*/}.uasset"
done
cd "$package"
loader=$(node -p 'require.resolve("tsx", {paths: [require.resolve("vite")]})')
node --import "$loader" preview/native-acceptance.mjs "$preview_url" "$WORK" "$models"
node --import "$loader" validation/render-template-motion.ts "$preview_url" "$WORK" "$models" preview/results
