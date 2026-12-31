#!/usr/bin/env bash
# Auto-formats Swift files using Apple's bundled `swift format`.
# Usage: ios/scripts/format.sh [path ...]
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/../.." && pwd)"
config="$repo_root/.swift-format"

if ! command -v swift >/dev/null 2>&1 || ! swift format --version >/dev/null 2>&1; then
    echo "Error: Swift 6 toolchain with 'swift format' is required." >&2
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

swift format format \
    --in-place \
    --configuration "$config" \
    --recursive \
    --parallel \
    "${targets[@]}"
