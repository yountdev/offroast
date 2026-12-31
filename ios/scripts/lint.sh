#!/usr/bin/env bash
# Checks Swift formatting and strict lint rules using Apple's bundled `swift format`.
# Usage: ios/scripts/lint.sh [path ...]
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../.." && pwd)"
config="$repo_root/.swift-format"

if ! command -v swift >/dev/null 2>&1 || ! swift format --version >/dev/null 2>&1; then
    echo "Error: Swift 6 toolchain with 'swift format' is required to check Swift files." >&2
    exit 1
fi

if [[ $# -gt 0 ]]; then
    targets=("$@")
else
    targets=(
        "$repo_root/ios/OffRoast"
        "$repo_root/ios/OffRoastTests"
        "$repo_root/ios/OffRoastUITests"
    )
fi

status=0

if ! swift format lint \
    --strict \
    --configuration "$config" \
    --recursive \
    --parallel \
    "${targets[@]}"; then
    status=1
fi

swift_files=()
for target in "${targets[@]}"; do
    if [[ -d "$target" ]]; then
        while IFS= read -r -d '' file; do
            swift_files+=("$file")
        done < <(find "$target" -type f -name '*.swift' -print0)
    elif [[ -f "$target" && "$target" == *.swift ]]; then
        swift_files+=("$target")
    fi
done

if [[ ${#swift_files[@]} -gt 0 ]]; then
    unformatted=()
    for file in "${swift_files[@]}"; do
        if ! diff -u "$file" <(swift format format --configuration "$config" "$file") >/dev/null 2>&1; then
            unformatted+=("$file")
        fi
    done

    if [[ ${#unformatted[@]} -gt 0 ]]; then
        echo "The following Swift files are not formatted according to .swift-format:" >&2
        for file in "${unformatted[@]}"; do
            echo "  $file" >&2
        done
        status=1
    fi
fi

if [[ $status -ne 0 ]]; then
    echo "Swift format/lint check failed. Run 'ios/scripts/format.sh' and 'ios/scripts/lint.sh' to fix." >&2
    exit 1
fi
