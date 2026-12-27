#!/bin/zsh
# Renders a few sample bags on the blank, each with its own crinkle seed, and a sheet of all of them.
# Usage: scripts/bag-art/samples.sh [OUT_DIR]
set -e
D=${0:A:h}; REPO=${D:h:h}; OUT=${1:-$D/out/samples}; mkdir -p $OUT
MODEL=${BAG_MODEL:-$D/model/bag.obj}
FILM=${FILM_TEX:-$D/model/Foil001/Foil001_2K-JPG_NormalGL.jpg}
bags=(
  "huye|name=Huye%20Mountain&country=Rwanda&bg=f3da81&ink=0a2460&a=cf3934&b=06296e&scene=mountain"
  "nyeri|name=Nyeri&country=Kenya&bg=f2c4c0&ink=5a1220&a=c8343a&b=7a1d2c&c=e08a86&scene=hills"
  "cerrado|name=Cerrado&country=Brazil&bg=e9d8c0&ink=3b2416&a=c9783a&b=5b3a24&c=a8805c&scene=terraces"
  "tarrazu|name=Tarraz%C3%BA&country=Costa%20Rica&bg=cfe0c8&ink=1d3b2a&a=e3a33a&b=2f5e3f&c=86ad84&scene=waves"
)
i=0
for entry in $bags; do
  name=${entry%%|*}; params=${entry#*|}; i=$((i+1))
  node $D/art.mjs "$D/bag.html?w=${ART_W:-992}&$params" $OUT/$name-art.png
  blender -b --factory-startup --disable-autoexec --python $D/blank_from_model.py -- \
    --out $OUT/$name-blank --model "$MODEL" --object bag --samples ${SAMPLES:-128} --film_tex "$FILM" --seed $i 2>&1 | grep -E 'DONE|Error|Traceback'
  blender -b --factory-startup --python $D/print.py -- $OUT/$name-blank $OUT/$name-art.png $OUT/$name.png 2>&1 | grep -E 'wrote|Error'
done
