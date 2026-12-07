#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail

# Launch the Noesis dev build from the checkout this script lives in,
# always using isolated Noesis-owned directories for user-data, extensions,
# shared-data, argv.json, and agent-plugins.
# Never touches ~/.vscode* or ~/.config/Code*, never migrates/copies/deletes
# user data, and never passes --password-store.

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname -- "${SCRIPT_PATH}")"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd -P)"

to_abs_path() {
	local p="$1"
	if [[ "${p}" == /* ]]; then
		printf '%s' "${p}"
	else
		printf '%s/%s' "$(pwd -P)" "${p}"
	fi
}

USER_DATA_DIR="$(to_abs_path "${NOESIS_USER_DATA_DIR:-${HOME}/.noesis-dev/user-data}")"
EXTENSIONS_DIR="$(to_abs_path "${NOESIS_EXTENSIONS_DIR:-${HOME}/.noesis-dev/extensions}")"

# Upstream src/bootstrap-node.ts:226-247 activates portable mode only when
# VSCODE_PORTABLE exists on disk. Setting VSCODE_PORTABLE redirects argv.json
# (src/mainImpl.ts:472-476, environmentService.ts:101-108), shared-data
# (environmentService.ts:163-166), agent-plugins (userDataProfile.ts:85-88),
# and policy.json (environmentService.ts:273-278) away from ~/.vscode-oss-dev
# and ~/.vscode-oss-shared into Noesis-owned directories.
if [[ "$(basename -- "${USER_DATA_DIR}")" == "user-data" ]]; then
	PORTABLE_DIR="$(dirname -- "${USER_DATA_DIR}")"
	if [[ "${PORTABLE_DIR}" == "/" ]]; then
		PORTABLE_DIR="${USER_DATA_DIR}"
	fi
else
	PORTABLE_DIR="${USER_DATA_DIR}"
fi

mkdir -p -- "${PORTABLE_DIR}"
PORTABLE_DIR="$(cd -- "${PORTABLE_DIR}" && pwd -P)"

SHARED_DATA_DIR="$(to_abs_path "${NOESIS_SHARED_DATA_DIR:-${PORTABLE_DIR}/shared-data}")"

export VSCODE_PORTABLE="${PORTABLE_DIR}"
unset VSCODE_AGENT_PLUGINS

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
	--shared-data-dir "${SHARED_DATA_DIR}" \
	"$@"
