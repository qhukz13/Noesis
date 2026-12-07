#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail

# Launch the Noesis dev build from the checkout this script lives in,
# always using an isolated user-data and extensions profile.
# Never uses VS Code's own directories (~/.vscode, ~/.config/Code,
# ~/.config/Code - Insiders), never migrates/copies/deletes user data,
# and never passes --password-store.

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname -- "${SCRIPT_PATH}")"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd -P)"

USER_DATA_DIR="${NOESIS_USER_DATA_DIR:-${HOME}/.noesis-dev/user-data}"
EXTENSIONS_DIR="${NOESIS_EXTENSIONS_DIR:-${HOME}/.noesis-dev/extensions}"

for arg in "$@"; do
	case "${arg}" in
		--)
			break
			;;
		--user-data-dir|--user-data-dir=*)
			printf 'noesis launch: do not pass --user-data-dir; set NOESIS_USER_DATA_DIR instead\n' >&2
			exit 2
			;;
		--extensions-dir|--extensions-dir=*|--extensionHomePath|--extensionHomePath=*)
			printf 'noesis launch: do not pass --extensions-dir; set NOESIS_EXTENSIONS_DIR instead\n' >&2
			exit 2
			;;
	esac
done

# Clear upstream environment variables that take precedence over or conflict
# with --user-data-dir / --extensions-dir:
# - VSCODE_PORTABLE: src/bootstrap-node.ts:226-247,
#   src/vs/platform/environment/node/userDataPath.ts:52-55,
#   src/vs/platform/environment/common/environmentService.ts:148-151
# - VSCODE_APPDATA: src/vs/platform/environment/node/userDataPath.ts:58-61
# - VSCODE_EXTENSIONS: src/vs/platform/environment/common/environmentService.ts:143-146
unset VSCODE_APPDATA
unset VSCODE_PORTABLE
unset VSCODE_EXTENSIONS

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
# Invoke via /usr/bin/env so Bash's `exec` builtin does not expand a relative
# script path to an absolute pathname before execve: upstream scripts/code.sh:9
# runs unquoted `readlink -f $0`, which breaks root resolution if $0 contains spaces.
exec /usr/bin/env -- ./scripts/code.sh \
	--user-data-dir "${USER_DATA_DIR}" \
	--extensions-dir "${EXTENSIONS_DIR}" \
	"$@"
