#!/bin/sh
set -eu
package=$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)
models=${1:?请传入 Manny、Quinn 原版与 Mixamo 目标 GLB 所在目录}
models=$(CDPATH='' cd -- "$models" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
source_url=https://raw.githubusercontent.com/nanojin/ue-thirdperson/a2c5352b9def08186f83ae7b6cc805df06abd000/Content/Characters/Mannequins/Animations
for asset in Manny/MM_Walk_Fwd Quinn/MF_Walk_Fwd; do
  curl -fsSL --retry 2 "$source_url/$asset.uasset" -o "$work/${asset##*/}.uasset"
done
cd "$package"
UE5_TEMPLATE_MOTIONS="$work" UE5_REFERENCE_MODELS="$models" pnpm exec vitest run --no-cache --config vitest.config.ts
