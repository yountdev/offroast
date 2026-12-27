#!/bin/zsh
# Renders the blank bag and prints the Huye Mountain test art onto it.
# Usage: scripts/bag-art/render.sh [OUT_DIR]
# BAG_MODEL: the bag model, default model/bag.obj (gitignored; its license is unconfirmed), SAMPLES: render samples.
set -e
D=${0:A:h}
REPO=${D:h:h}
OUT=${1:-$D/out}; [[ $# -gt 0 ]] && shift
MODEL=${BAG_MODEL:-$D/model/bag.obj}
# Fine crinkles: ambientCG Foil001 (CC0), normal map only
FILM=${FILM_TEX:-$D/model/Foil001/Foil001_2K-JPG_NormalGL.jpg}
mkdir -p $OUT
node $D/art.mjs "$D/bag.html?w=${ART_W:-992}" $OUT/huye-art.png
blender -b --factory-startup --disable-autoexec --python $D/blank_from_model.py -- \
  --out $OUT/blank --model "$MODEL" --object bag --samples ${SAMPLES:-160} --film_tex "$FILM" --seed ${SEED:-0} "$@" 2>&1 | grep -E 'ART|CAL|DONE|Error|Traceback'
blender -b --factory-startup --python $D/print.py -- $OUT/blank $OUT/huye-art.png $OUT/huye.png 2>&1 | grep -E 'wrote|Error'
blender -b --factory-startup --python $D/print.py -- $OUT/blank $OUT/huye-art.png $OUT/huye-compare.png \
  --ref $REPO/public/demo-bags/30-e67f6bf5b640.webp 2>&1 | grep -E 'wrote|Error'
