#!/usr/bin/env bash
# Usage: offsite.sh test FOLDER        checks a downloaded Backblaze copy, then deletes what it opened
#        offsite.sh open FOLDER OUT    also keeps OUT/dump.sql, OUT/photos and OUT/removals.json
# Put the newest file from the removals folder at Backblaze in FOLDER too. It lists accounts removed since the copy.
# The private key is pasted in and never saved. Pasting the whole key file works too.
set -euo pipefail
usage() { echo "Usage: offsite.sh test FOLDER, or offsite.sh open FOLDER OUT" >&2; exit 1; }
fail() { echo "$1" >&2; exit 1; }
[ $# -ge 2 ] || usage
FROM=$(CDPATH= cd -- "$2" && pwd) || fail "There's no folder $2"
TMP=$(mktemp -d)
TTY= STAGE= STOPPED=
finish() {
  # First, so a second Ctrl-C or a closed window can't leave members' data behind.
  trap "" INT TERM HUP QUIT
  rm -rf "$TMP"
  if [ "$STAGE" = unpacking ]; then rm -rf "$OUT/dump.sql" "$OUT/photos" "$OUT/removals.json"; fi
  if [ -n "$TTY" ]; then
    # Throws away anything pasted after the key, or the shell would show it, run it and save it in its history.
    sleep 0.3
    perl -MPOSIX -e 'POSIX::tcflush(0, TCIFLUSH)' <&3 || true
    stty "$TTY" <&3 || true
  fi
  if [ -n "$STOPPED" ] && [ "$STAGE" = unpacked ]; then echo "Stopped before the checks finished. The unpacked files are in $OUT." >&2 || true; fi
}
trap finish EXIT
trap 'STOPPED=1; exit 130' INT TERM HUP QUIT
case "$1" in
  test) OUT="$TMP" ;;
  open) [ $# -eq 3 ] || usage; OUT="$3" ;;
  *) usage ;;
esac
umask 077
mkdir -p "$OUT"
# A broken link doesn't count as existing, so links are checked too.
absent() { [ ! -e "$1" ] && [ ! -L "$1" ]; }
absent "$OUT/dump.sql" && absent "$OUT/removals.json" && absent "$OUT/photos" || fail "$OUT already has a dump.sql, photos or removals.json"
# Backblaze may add the folder to a downloaded file's name, or keep the folder, and browsers add " (1)" to a second download.
# Links in $IN give each file its own name back.
IN="$TMP/in"
mkdir "$IN"
take() {
  local found="$FROM/$1"
  if [ ! -f "$found" ]; then
    found=$(find "$FROM" -maxdepth 2 -type f \( -name "*$1" -o -name "*${1%.age} ([0-9]*).age" \))
    [ -n "$found" ] || return 1
    [ "$(printf '%s\n' "$found" | wc -l)" -eq 1 ] || fail "$FROM has more than one $1. Keep only one copy in it."
  fi
  ln -s "$found" "$IN/$1"
}
take manifest.json.age || fail "No manifest.json.age in $FROM, so this copy wasn't finished"

# -icanon, because a terminal cuts lines at 1,024 characters and the public key in a key file is longer.
# The terminal stays open as 3, since stdin is a file while the photos are unpacked.
if [ -t 0 ]; then exec 3<&0; TTY=$(stty -g); stty -echo -icanon min 1 time 0; fi
echo "Paste the private key and press Enter (it stays hidden):"
KEY=
while [[ "$KEY" != AGE-SECRET-KEY-* ]]; do
  read -r KEY || [ -n "$KEY" ] || fail "No private key was pasted. It starts with AGE-SECRET-KEY-"
  KEY=${KEY//[[:space:]]/}
done
# macOS's bash keeps lines pasted after the key, and would read them as the first lines of the next file.
while read -r _; do :; done < /dev/null
decrypt() { printf '%s\n' "$KEY" | age --decrypt --identity - "$IN/$1"; }

decrypt manifest.json.age > "$TMP/manifest.json"
field() { node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]]' "$TMP/manifest.json" "$1"; }
node -e 'for (const f of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).files) console.log(`${f.sha256}  ${f.name}`)' "$TMP/manifest.json" > "$TMP/sums"
while read -r _ name; do take "$name" || true; done < "$TMP/sums"
(cd "$IN" && shasum -a 256 --check --quiet "$TMP/sums") || fail "A file is missing or damaged. Download it again."

# The newest, going by the date in the name.
D='[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
LIST=$(find "$FROM" -maxdepth 2 -type f \( -name "*$D.removals.json.age" -o -name "*$D.removals.json ([0-9]*).age" \) | sed -E 's/^.*(.{10})\.removals\.json( \([0-9]+\))?\.age$/\1 &/' | sort | tail -n 1 | cut -c 12-)
if [ -n "$LIST" ]; then
  ln -s "$LIST" "$IN/list.age"
  decrypt list.age > "$TMP/list.json" && node "$(dirname "$0")/removals.mjs" "$TMP/list.json" "$(field saved)" > "$TMP/about" ||
    fail "$(basename "$LIST") can't be used. Download the newest one, or move it out of the folder to go on without a list."
else
  echo "WARNING: there's no removal list in $FROM, so accounts removed after this copy was made would come back. Download the newest file from the removals folder at Backblaze." > "$TMP/about"
fi

# Again, since another run can have made them during the prompt. mkdir also fails if photos is there.
absent "$OUT/dump.sql" && absent "$OUT/removals.json" && mkdir "$OUT/photos" 2>/dev/null || fail "$OUT already has a dump.sql, photos or removals.json"
[ "$1" = test ] || STAGE=unpacking
[ "$1" = test ] || [ -z "$LIST" ] || cp "$TMP/list.json" "$OUT/removals.json"
decrypt db.sql.gz.age | gunzip > "$OUT/dump.sql"
while read -r _ name; do
  case "$name" in photos-*) decrypt "$name" | tar -x -C "$OUT/photos" ;; esac
done < "$TMP/sums"
KEY=
[ "$1" = test ] || STAGE=unpacked

cat "$TMP/about"
sqlite3 -bail "$TMP/test.db" < "$OUT/dump.sql"
[ "$(sqlite3 "$TMP/test.db" 'PRAGMA integrity_check')" = ok ] || fail "The database is damaged"
[ -z "$(sqlite3 "$TMP/test.db" 'PRAGMA foreign_key_check')" ] || fail "The database has broken links between tables"
missing=0
while read -r key; do [ -s "$OUT/photos/$key" ] || missing=$((missing + 1)); done < <(sqlite3 "$TMP/test.db" 'SELECT image_key FROM bags WHERE image_key IS NOT NULL')
# Everything except the purge list, which is how the manifest counts.
photos=$(cd "$OUT/photos" && find . -type f -not -path './ledger/purged/*' | wc -l | tr -d ' ')
if [ "$photos" != "$(field photos)" ] || [ "$missing" -gt "$(field missing)" ]; then
  echo "The photos don't match the copy's own list: $photos unpacked, $(field photos) expected, and $missing used by bags are missing, $(field missing) expected." >&2
  [ "$1" = test ] || echo "The database and every photo in the copy are in $OUT and can be used. Check the missing photos before going on." >&2
  exit 1
fi
echo "PASSED: $(field dump) has $(field tables) tables and $(sqlite3 "$TMP/test.db" 'SELECT count(*) FROM bags') bags, with $photos photos, $missing missing."
