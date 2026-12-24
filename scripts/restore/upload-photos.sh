#!/usr/bin/env bash
# Usage: upload-photos.sh FOLDER BUCKET --remote
# Uploads unpacked photos under the names the database uses, and the purge list.
set -euo pipefail
DIR="$1" BUCKET="$2"
shift 2
(cd "$DIR" && find . -type f | sed 's#^\./##') | while read -r key; do
  ext="${key##*.}"
  [ "$ext" = jpg ] && ext=jpeg
  type="image/$ext"
  [[ "$key" == ledger/* ]] && type=text/plain
  npx wrangler r2 object put "$BUCKET/$key" --file "$DIR/$key" --content-type "$type" "$@" < /dev/null > /dev/null
  echo "$key"
done
