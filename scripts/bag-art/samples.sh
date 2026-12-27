#!/bin/zsh
# Renders a few sample bags on the blank, each with its own crinkle seed, and a sheet of all of them.
# Usage: scripts/bag-art/samples.sh [OUT_DIR]
set -e
D=${0:A:h}; REPO=${D:h:h}; OUT=${1:-$D/out/samples}; mkdir -p $OUT
MODEL=${BAG_MODEL:-$D/model/bag.obj}
FILM=${FILM_TEX:-$D/model/Foil001/Foil001_2K-JPG_NormalGL.jpg}
bags=(
  "huye|name=Huye%20Mountain&country=Rwanda&bg=f3da81&ink=0a2460&a=cf3934&b=06296e&scene=mountain"
  "nyeri|name=Nyeri&country=Kenya&bg=f4cfc6&ink=5a1220&a=c8343a&b=7a1d2c&c=fbe9e2&scene=stripes"
  "yirgacheffe|name=Yirgacheffe&country=Ethiopia&bg=ddd3ea&ink=3a2458&a=8a63b8&b=3f6b4a&c=f3eef8&scene=blossom"
  "cerrado|name=Cerrado&country=Brazil&bg=ead9c2&ink=3b2416&a=b8722f&b=5b3a24&c=d9bf9c&scene=beans"
  "tarrazu|name=Tarraz%C3%BA&country=Costa%20Rica&bg=d4e6d0&ink=1d3b2a&a=c9362f&b=2f5e3f&c=7fae7c&scene=branch"
  "narino|name=Nari%C3%B1o&country=Colombia&bg=f7d9b9&ink=173f4a&a=e8742f&b=1e5b66&c=f5b25a&scene=arches"
)
i=0
for entry in $bags; do
  name=${entry%%|*}; params=${entry#*|}; i=$((i+1))
  node $D/art.mjs "$D/bag.html?w=${ART_W:-992}&$params" $OUT/$name-art.png
  node $D/art.mjs "$D/bag.html?w=${ART_W:-992}&side=1&$params" $OUT/$name-side.png
  blender -b --factory-startup --disable-autoexec --python $D/blank_from_model.py -- \
    --out $OUT/$name-blank --model "$MODEL" --object bag --samples ${SAMPLES:-128} --film_tex "$FILM" --seed $i 2>&1 | grep -E 'VARY|DONE|Error|Traceback'
  blender -b --factory-startup --python $D/print.py -- $OUT/$name-blank $OUT/$name-art.png $OUT/$name.png --side $OUT/$name-side.png 2>&1 | grep -E 'wrote|Error'
done
