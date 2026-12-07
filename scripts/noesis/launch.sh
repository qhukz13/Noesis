#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail

# Launch the Noesis dev build from the checkout this script lives in,
# always using an isolated user-data and extensions profile.
# Never touches ~/.vscode* or ~/.config/Code*, never migrates/copies/deletes
# user data, and never passes --password-store.

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname -- "${SCRIPT_PATH}")"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd -P)"

USER_DATA_DIR="${NOESIS_USER_DATA_DIR:-${HOME}/.noesis-dev/user-data}"
EXTENSIONS_DIR="${NOESIS_EXTENSIONS_DIR:-${HOME}/.noesis-dev/extensions}"

if [[ -n "${NOESIS_NODE_BIN:-}" ]]; then
	export PATH="${NOESIS_NODE_BIN}:${PATH}"
fi

if [[ "${NOESIS_SKIP_PRELAUNCH:-}" == "1" ]]; then
	export VSCODE_SKIP_PRELAUNCH=1
else
	unset VSCODE_SKIP_PRELAUNCH
fi

CODE_SH="${REPO_ROOT}/scripts/code.sh"
if [[ ! -x "${CODE_SH}" ]]; then
	printf 'noesis launch: missing executable %s\n' "${CODE_SH}" >&2
	exit 1
fi

cd -- "${REPO_ROOT}"
exec "${CODE_SH}" \
	--user-data-dir "${USER_DATA_DIR}" \
	--extensions-dir "${EXTENSIONS_DIR}" \
	"$@"
