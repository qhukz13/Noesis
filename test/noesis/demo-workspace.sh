#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail
if (( $# > 1 )); then
	printf 'Usage: bash demo-workspace.sh [new-directory]\n' >&2
	exit 1
fi
sample="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/fixtures/walkthrough-sample" && pwd -P)"
repo="$(cd -- "$sample/../../../.." && pwd -P)"
if (( $# == 1 )); then
	# Require an existing parent and a fresh destination; resolve symlink parents.
	parent="$(cd -- "$(dirname -- "$1")" && pwd -P)"
	destination="$parent/$(basename -- "$1")"
else
	parent="$(cd -- "${TMPDIR:-/tmp}" && pwd -P)"
	destination=''
fi
case "$parent/" in
	"$repo/"*) printf 'Demo destination must be outside the repository\n' >&2; exit 1 ;;
esac
if [[ -z "$destination" ]]; then
	destination="$(mktemp -d "$parent/noesis-walkthrough.XXXXXX")"
else
	mkdir -- "$destination"
fi
cp -R -- "$sample/." "$destination/"
printf '%s\n' "$destination"
