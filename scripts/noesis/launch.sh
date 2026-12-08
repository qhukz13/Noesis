#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail

# Launch the Noesis dev build from the checkout this script lives in,
# always using an isolated user-data and extensions profile.
# Never uses VS Code's own directories (~/.vscode, ~/.config/Code,
# ~/.config/Code - Insiders), and never migrates/copies/deletes user data.
#
# Passes --password-store=basic by default (overridable via
# NOESIS_PASSWORD_STORE; empty or "auto" omits the flag to keep upstream
# auto-detection) so secrets such as GitHub/Copilot sign-in persist when no
# OS keyring / libsecret provider is available.
# Security trade-off: `basic` stores secrets in the profile's state database
# protected only by a fixed key (obfuscation rather than encryption). That is
# acceptable for this dev profile by founder decision (2026-12-08). Existing
# secrets written under a different store cannot be decrypted and are deleted
# by upstream (src/vs/platform/secrets/common/secrets.ts:139-160), so
# switching stores may require signing in once more.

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
		--password-store|--password-store=*)
			printf 'noesis launch: do not pass --password-store; set NOESIS_PASSWORD_STORE instead\n' >&2
			exit 2
			;;
	esac
done

LAUNCH_ARGS=(
	--user-data-dir "${USER_DATA_DIR}"
	--extensions-dir "${EXTENSIONS_DIR}"
)

# Validate NOESIS_PASSWORD_STORE (unset defaults to "basic"; empty string or
# "auto" omits --password-store to keep upstream auto-detection).
# Verified in this tree:
# - src/vs/platform/environment/node/argv.ts:195 ('password-store': { type: 'string' };
#   no enum validation)
# - src/mainImpl.ts:274-275,308-315 (loaded by src/main.ts:10; forwards argv.json
#   'password-store' to Electron via app.commandLine.appendSwitch on Linux and only
#   migrates legacy 'gnome'/'gnome-keyring' to 'gnome-libsecret', with no other validation)
# - src/vs/platform/encryption/common/encryptionService.ts:28-36,47-49
#   (PasswordStoreCLIOption: basic, gnome-libsecret, kwallet, kwallet5;
#   KnownStorageProvider also includes kwallet6)
# - src/vs/platform/encryption/electron-main/encryptionMainService.ts:26-31
#   (checks app.commandLine.getSwitchValue('password-store') === 'basic' to enable
#   safeStorage plain-text fallback)
PASSWORD_STORE="${NOESIS_PASSWORD_STORE-basic}"
case "${PASSWORD_STORE}" in
	""|auto)
		;;
	basic|gnome-libsecret|kwallet|kwallet5|kwallet6)
		LAUNCH_ARGS+=("--password-store=${PASSWORD_STORE}")
		;;
	*)
		printf 'noesis launch: invalid NOESIS_PASSWORD_STORE %q; expected one of: basic, gnome-libsecret, kwallet, kwallet5, kwallet6, auto, or empty\n' "${PASSWORD_STORE}" >&2
		exit 2
		;;
esac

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
	"${LAUNCH_ARGS[@]}" \
	"$@"
