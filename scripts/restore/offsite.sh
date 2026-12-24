#!/usr/bin/env bash
# Usage: offsite.sh test FOLDER        checks a downloaded Backblaze copy, then deletes what it opened
#        offsite.sh open FOLDER OUT    also keeps OUT/dump.sql and OUT/photos
# The private key is typed in and never saved.
set -euo pipefail
usage() { echo "Usage: offsite.sh test FOLDER, or offsite.sh open FOLDER OUT" >&2; exit 1; }
[ $# -ge 2 ] || usage
FROM="$2"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
case "$1" in
  test) OUT="$TMP" ;;
  open) [ $# -eq 3 ] || usage; OUT="$3" ;;
  *) usage ;;
esac
umask 077
mkdir -p "$OUT"
[ ! -e "$OUT/dump.sql" ] && [ ! -e "$OUT/photos" ] || { echo "$OUT already has a dump.sql or photos" >&2; exit 1; }
[ -f "$FROM/manifest.json.age" ] || { echo "No manifest.json.age in $FROM, so this copy wasn't finished" >&2; exit 1; }

read -rsp "Paste the private key and press Enter (it stays hidden): " KEY
echo
KEY=$(printf %s "$KEY" | tr -d '[:space:]')
decrypt() { printf '%s\n' "$KEY" | age --decrypt --identity - "$FROM/$1"; }

decrypt manifest.json.age > "$TMP/manifest.json"
field() { node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]' "$TMP/manifest.json" "$1"; }
node -e 'for (const f of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).files) console.log(`${f.sha256}  ${f.name}`)' "$TMP/manifest.json" > "$TMP/sums"
(cd "$FROM" && shasum -a 256 --check --quiet "$TMP/sums") || { echo "A file is missing or damaged. Download it again." >&2; exit 1; }

decrypt db.sql.gz.age | gunzip > "$OUT/dump.sql"
mkdir "$OUT/photos"
while read -r _ name; do
  case "$name" in photos-*) decrypt "$name" | tar -x -C "$OUT/photos" ;; esac
done < "$TMP/sums"
unset KEY

sqlite3 -bail "$TMP/test.db" < "$OUT/dump.sql"
[ "$(sqlite3 "$TMP/test.db" 'PRAGMA integrity_check')" = ok ] || { echo "The database is damaged" >&2; exit 1; }
[ -z "$(sqlite3 "$TMP/test.db" 'PRAGMA foreign_key_check')" ] || { echo "The database has broken links between tables" >&2; exit 1; }
missing=0
while read -r key; do [ -s "$OUT/photos/$key" ] || missing=$((missing + 1)); done < <(sqlite3 "$TMP/test.db" 'SELECT image_key FROM bags WHERE image_key IS NOT NULL')
photos=$(find "$OUT/photos" -type f -not -path '*/ledger/*' | wc -l | tr -d ' ')
[ "$photos" = "$(field photos)" ] || { echo "Unpacked $photos photos, but the copy should have $(field photos)" >&2; exit 1; }
[ "$missing" -le "$(field missing)" ] || { echo "$missing photos are missing" >&2; exit 1; }
echo "PASSED: $(field dump) has $(field tables) tables and $(sqlite3 "$TMP/test.db" 'SELECT count(*) FROM bags') bags, with $photos photos, $missing missing."
