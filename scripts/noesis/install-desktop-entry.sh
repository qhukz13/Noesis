#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail

# Install or uninstall the user-level Linux desktop entry for the Noesis dev
# build at ~/.local/share/applications/noesis-dev.desktop (no sudo, no system
# directories, no URL scheme handler registration).

readonly MARKER="# Managed-By: noesis-install-desktop-entry"

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname -- "${SCRIPT_PATH}")"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../.." && pwd -P)"

LAUNCH_SH="${REPO_ROOT}/scripts/noesis/launch.sh"
ICON_PATH="${REPO_ROOT}/resources/linux/code.png"
APPS_DIR="${HOME}/.local/share/applications"
DESKTOP_FILE="${APPS_DIR}/noesis-dev.desktop"

DRY_RUN=0
UNINSTALL=0

usage() {
	printf 'Usage: %s [--dry-run] [--uninstall] [--help]\n' "$0"
}

while (( $# > 0 )); do
	case "$1" in
		--dry-run)
			DRY_RUN=1
			;;
		--uninstall)
			UNINSTALL=1
			;;
		-h|--help)
			usage
			exit 0
			;;
		*)
			printf 'install-desktop-entry: unknown option: %s\n' "$1" >&2
			usage >&2
			exit 2
			;;
	esac
	shift
done

is_managed_file() {
	local file="$1"
	[[ -f "${file}" && ! -L "${file}" ]] && grep -Fqx -- "${MARKER}" "${file}"
}

refresh_desktop_database() {
	if [[ -d "${APPS_DIR}" ]] && command -v update-desktop-database >/dev/null 2>&1; then
		update-desktop-database "${APPS_DIR}" || true
	fi
}

escape_desktop_string() {
	local value="$1"
	local bs='\'
	local tab=$'\t'

	value="${value//"${bs}"/"${bs}${bs}"}"
	value="${value//"${tab}"/"${bs}t"}"
	printf '%s' "${value}"
}

format_exec_path() {
	local path="$1"
	local reserved_re='[[:space:]"'\''`><~|&;*?#()$]'
	local bs='\'
	local dq='"'
	local bt='`'
	local ds='$'

	path="${path//%/%%}"
	if [[ "${path}" =~ ${reserved_re} || "${path}" == *"${bs}"* ]]; then
		path="${path//"${bs}"/"${bs}${bs}"}"
		path="${path//"${dq}"/"${bs}${dq}"}"
		path="${path//"${bt}"/"${bs}${bt}"}"
		path="${path//"${ds}"/"${bs}${ds}"}"
		path="\"${path}\""
	fi
	escape_desktop_string "${path}"
}

render_desktop_entry() {
	local exec_path
	local icon_value
	exec_path="$(format_exec_path "${LAUNCH_SH}")"
	icon_value="$(escape_desktop_string "${ICON_PATH}")"

	cat <<EOF
[Desktop Entry]
${MARKER}
# StartupWMClass: Electron dev builds read package.json:2 ("name": "code-oss-dev");
# src/mainImpl.ts:70-78 only calls app.setDesktopName() for Snaps or when
# /usr/share/applications/com.visualstudio.CodeOSS.desktop (product.json:31) exists.
# Verify on a running window with: xprop WM_CLASS
Type=Application
Name=Noesis Dev
Comment=AI writes code. Humans should still understand it.
Exec=${exec_path} %F
Icon=${icon_value}
Terminal=false
Categories=Development;IDE;TextEditor;
StartupWMClass=code-oss-dev
EOF
}

if (( UNINSTALL == 1 )); then
	if [[ ! -e "${DESKTOP_FILE}" && ! -L "${DESKTOP_FILE}" ]]; then
		printf 'Not installed: %s\n' "${DESKTOP_FILE}"
		exit 0
	fi
	if ! is_managed_file "${DESKTOP_FILE}"; then
		printf 'install-desktop-entry: refusing to remove %s (missing marker "%s")\n' "${DESKTOP_FILE}" "${MARKER}" >&2
		exit 1
	fi
	if (( DRY_RUN == 1 )); then
		printf 'Would remove: %s\n' "${DESKTOP_FILE}"
		exit 0
	fi
	rm -- "${DESKTOP_FILE}"
	refresh_desktop_database
	printf 'Removed: %s\n' "${DESKTOP_FILE}"
	exit 0
fi

if [[ "${REPO_ROOT}" == *$'\n'* || "${REPO_ROOT}" == *$'\r'* ]]; then
	printf 'install-desktop-entry: repository path must not contain newlines or carriage returns\n' >&2
	exit 1
fi

if [[ ! -f "${LAUNCH_SH}" ]]; then
	printf 'install-desktop-entry: missing launcher %s\n' "${LAUNCH_SH}" >&2
	exit 1
fi

if [[ ! -x "${LAUNCH_SH}" ]]; then
	printf 'install-desktop-entry: launcher is not executable: %s\n' "${LAUNCH_SH}" >&2
	exit 1
fi

if [[ ! -f "${ICON_PATH}" ]]; then
	printf 'install-desktop-entry: missing icon %s\n' "${ICON_PATH}" >&2
	exit 1
fi

if (( DRY_RUN == 1 )); then
	render_desktop_entry
	exit 0
fi

if [[ -e "${DESKTOP_FILE}" || -L "${DESKTOP_FILE}" ]]; then
	if ! is_managed_file "${DESKTOP_FILE}"; then
		printf 'install-desktop-entry: refusing to overwrite %s (missing marker "%s")\n' "${DESKTOP_FILE}" "${MARKER}" >&2
		exit 1
	fi
fi

mkdir -p -- "${APPS_DIR}"
render_desktop_entry > "${DESKTOP_FILE}"
refresh_desktop_database
printf 'Installed: %s\n' "${DESKTOP_FILE}"
