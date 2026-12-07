#!/usr/bin/env bash
# Copyright (c) Microsoft Corporation. All rights reserved.
# Licensed under the MIT License.
set -euo pipefail

SCRIPT_PATH="$(readlink -f -- "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname -- "${SCRIPT_PATH}")"
REPO_ROOT="$(cd -- "${SCRIPT_DIR}/../../.." && pwd -P)"

INSTALL_SCRIPT="${REPO_ROOT}/scripts/noesis/install-desktop-entry.sh"
LAUNCH_SCRIPT="${REPO_ROOT}/scripts/noesis/launch.sh"
ICON_PATH="${REPO_ROOT}/resources/linux/code.png"
MARKER="# Managed-By: noesis-install-desktop-entry"

TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/noesis-desktop-entry-test.XXXXXX")"
cleanup() {
	rm -rf -- "${TMP_ROOT}"
}
trap cleanup EXIT

TEST_HOME="${TMP_ROOT}/home"
mkdir -p -- "${TEST_HOME}"
APPS_DIR="${TEST_HOME}/.local/share/applications"
DESKTOP_FILE="${APPS_DIR}/noesis-dev.desktop"

fail() {
	printf 'FAIL: %s\n' "$1" >&2
	exit 1
}

assert_line_present() {
	local haystack="$1"
	local expected="$2"
	local label="$3"
	if ! grep -Fqx -- "${expected}" <<< "${haystack}"; then
		fail "${label}: missing exact line: ${expected}"
	fi
}

assert_not_present() {
	local haystack="$1"
	local forbidden="$2"
	local label="$3"
	if grep -Fq -- "${forbidden}" <<< "${haystack}"; then
		fail "${label}: unexpected content found: ${forbidden}"
	fi
}

# 1. --dry-run prints the desktop entry and writes nothing
dry_output="$(HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" --dry-run)"
if [[ -e "${DESKTOP_FILE}" || -e "${TEST_HOME}/.local" ]]; then
	fail "--dry-run must not create any files or directories"
fi

assert_line_present "${dry_output}" "[Desktop Entry]" "dry-run"
assert_line_present "${dry_output}" "${MARKER}" "dry-run"
assert_line_present "${dry_output}" "Type=Application" "dry-run"
assert_line_present "${dry_output}" "Name=Noesis Dev" "dry-run"
assert_line_present "${dry_output}" "Comment=AI writes code. Humans should still understand it." "dry-run"
assert_line_present "${dry_output}" "Exec=${LAUNCH_SCRIPT} %F" "dry-run"
assert_line_present "${dry_output}" "Icon=${ICON_PATH}" "dry-run"
assert_line_present "${dry_output}" "Terminal=false" "dry-run"
assert_line_present "${dry_output}" "Categories=Development;IDE;TextEditor;" "dry-run"
assert_line_present "${dry_output}" "StartupWMClass=code-oss-dev" "dry-run"
assert_not_present "${dry_output}" "x-scheme-handler" "dry-run"
assert_not_present "${dry_output}" "MimeType=" "dry-run"
assert_not_present "${dry_output}" "--password-store" "dry-run"

# 2. Real install writes only ~/.local/share/applications/noesis-dev.desktop
HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" >/dev/null
if [[ ! -f "${DESKTOP_FILE}" || -L "${DESKTOP_FILE}" ]]; then
	fail "install did not create regular file ${DESKTOP_FILE}"
fi

installed_content="$(cat -- "${DESKTOP_FILE}")"
if [[ "${installed_content}" != "${dry_output}" ]]; then
	fail "installed desktop entry differs from --dry-run output"
fi

# 3. Re-install over a managed file succeeds
HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" >/dev/null
if [[ "$(cat -- "${DESKTOP_FILE}")" != "${dry_output}" ]]; then
	fail "re-install over managed file changed content unexpectedly"
fi

# 4. --uninstall removes only noesis-dev.desktop
SIBLING_FILE="${APPS_DIR}/other-app.desktop"
printf '[Desktop Entry]\nName=Other App\n' > "${SIBLING_FILE}"
HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" --uninstall >/dev/null
if [[ -e "${DESKTOP_FILE}" ]]; then
	fail "--uninstall did not remove ${DESKTOP_FILE}"
fi
if [[ ! -f "${SIBLING_FILE}" ]]; then
	fail "--uninstall removed unrelated file ${SIBLING_FILE}"
fi

# 5. --uninstall when already absent succeeds cleanly
HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" --uninstall >/dev/null

# 6. Refusal to overwrite or uninstall a foreign file (missing marker)
FOREIGN_CONTENT="[Desktop Entry]
Name=Foreign Entry"
printf '%s\n' "${FOREIGN_CONTENT}" > "${DESKTOP_FILE}"

if HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" >/dev/null 2>&1; then
	fail "install must refuse to overwrite a foreign desktop file"
fi
if [[ "$(cat -- "${DESKTOP_FILE}")" != "${FOREIGN_CONTENT}" ]]; then
	fail "install modified a foreign desktop file"
fi

if HOME="${TEST_HOME}" bash "${INSTALL_SCRIPT}" --uninstall >/dev/null 2>&1; then
	fail "--uninstall must refuse to remove a foreign desktop file"
fi
if [[ "$(cat -- "${DESKTOP_FILE}")" != "${FOREIGN_CONTENT}" ]]; then
	fail "--uninstall modified or removed a foreign desktop file"
fi

# 7. Verify launch.sh isolation, env handling, arg forwarding, and no --password-store
#    using a stub scripts/code.sh in an isolated temporary checkout (no Electron).
FAKE_REPO="${TMP_ROOT}/fake-repo"
mkdir -p -- "${FAKE_REPO}/scripts/noesis"
cp -- "${LAUNCH_SCRIPT}" "${FAKE_REPO}/scripts/noesis/launch.sh"
cat > "${FAKE_REPO}/scripts/code.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf 'PWD=%s\n' "$(pwd -P)"
printf 'PATH=%s\n' "${PATH}"
printf 'VSCODE_SKIP_PRELAUNCH=%s\n' "${VSCODE_SKIP_PRELAUNCH-<unset>}"
for arg in "$@"; do
	printf 'ARG=%s\n' "${arg}"
done
EOF
chmod +x -- "${FAKE_REPO}/scripts/code.sh" "${FAKE_REPO}/scripts/noesis/launch.sh"

# Default launch: isolated profile, VSCODE_SKIP_PRELAUNCH cleared unless NOESIS_SKIP_PRELAUNCH=1
launch_default="$(
	HOME="${TEST_HOME}" \
	VSCODE_SKIP_PRELAUNCH=1 \
	NOESIS_SKIP_PRELAUNCH= \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	NOESIS_NODE_BIN= \
	bash "${FAKE_REPO}/scripts/noesis/launch.sh" --new-window "/tmp/my workspace"
)"
assert_line_present "${launch_default}" "PWD=$(cd -- "${FAKE_REPO}" && pwd -P)" "launch-default"
assert_line_present "${launch_default}" "VSCODE_SKIP_PRELAUNCH=<unset>" "launch-default"
assert_line_present "${launch_default}" "ARG=--user-data-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/user-data" "launch-default"
assert_line_present "${launch_default}" "ARG=--extensions-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/extensions" "launch-default"
assert_line_present "${launch_default}" "ARG=--new-window" "launch-default"
assert_line_present "${launch_default}" "ARG=/tmp/my workspace" "launch-default"
assert_not_present "${launch_default}" "--password-store" "launch-default"

# Custom overrides: custom dirs, NOESIS_NODE_BIN prepended, NOESIS_SKIP_PRELAUNCH=1
CUSTOM_NODE_BIN="${TMP_ROOT}/custom-node/bin"
launch_custom="$(
	HOME="${TEST_HOME}" \
	NOESIS_SKIP_PRELAUNCH=1 \
	NOESIS_USER_DATA_DIR="${TMP_ROOT}/ud" \
	NOESIS_EXTENSIONS_DIR="${TMP_ROOT}/ext" \
	NOESIS_NODE_BIN="${CUSTOM_NODE_BIN}" \
	bash "${FAKE_REPO}/scripts/noesis/launch.sh" /some/folder
)"
assert_line_present "${launch_custom}" "VSCODE_SKIP_PRELAUNCH=1" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/ud" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/ext" "launch-custom"
assert_line_present "${launch_custom}" "ARG=/some/folder" "launch-custom"
if ! grep -Fq -- "PATH=${CUSTOM_NODE_BIN}:" <<< "${launch_custom}"; then
	fail "launch-custom: expected NOESIS_NODE_BIN prepended to PATH"
fi
assert_not_present "${launch_custom}" "--password-store" "launch-custom"

if [[ -e "${TEST_HOME}/.vscode" || -e "${TEST_HOME}/.config" ]]; then
	fail "launch or installer must never create ~/.vscode or ~/.config"
fi

printf 'PASS: desktop-entry and launch self-tests passed\n'
