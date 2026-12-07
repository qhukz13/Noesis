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

RAW_TMP_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/noesis-desktop-entry-test.XXXXXX")"
TMP_ROOT="$(cd -- "${RAW_TMP_ROOT}" && pwd -P)"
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

assert_no_forbidden_profile_refs() {
	local output="$1"
	local label="$2"
	local profile_lines
	profile_lines="$(grep -E '^(VSCODE_PORTABLE|VSCODE_AGENT_PLUGINS|ARG)=' <<< "${output}")"
	assert_not_present "${profile_lines}" ".vscode" "${label}"
	assert_not_present "${profile_lines}" ".config" "${label}"
}

# 0. Both scripts must have executable permissions so desktop Exec and ./scripts/noesis/... work
if [[ ! -x "${LAUNCH_SCRIPT}" ]]; then
	fail "${LAUNCH_SCRIPT} must be executable"
fi
if [[ ! -x "${INSTALL_SCRIPT}" ]]; then
	fail "${INSTALL_SCRIPT} must be executable"
fi

# 1. --dry-run prints the desktop entry and writes nothing (invoked directly, not via bash)
dry_output="$(HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" --dry-run)"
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
HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" >/dev/null
if [[ ! -f "${DESKTOP_FILE}" || -L "${DESKTOP_FILE}" ]]; then
	fail "install did not create regular file ${DESKTOP_FILE}"
fi

installed_content="$(cat -- "${DESKTOP_FILE}")"
if [[ "${installed_content}" != "${dry_output}" ]]; then
	fail "installed desktop entry differs from --dry-run output"
fi

# 3. Re-install over a managed file succeeds
HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" >/dev/null
if [[ "$(cat -- "${DESKTOP_FILE}")" != "${dry_output}" ]]; then
	fail "re-install over managed file changed content unexpectedly"
fi

# 4. --uninstall removes only noesis-dev.desktop
SIBLING_FILE="${APPS_DIR}/other-app.desktop"
printf '[Desktop Entry]\nName=Other App\n' > "${SIBLING_FILE}"
HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" --uninstall >/dev/null
if [[ -e "${DESKTOP_FILE}" ]]; then
	fail "--uninstall did not remove ${DESKTOP_FILE}"
fi
if [[ ! -f "${SIBLING_FILE}" ]]; then
	fail "--uninstall removed unrelated file ${SIBLING_FILE}"
fi

# 5. --uninstall when already absent succeeds cleanly
HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" --uninstall >/dev/null

# 6. Refusal to overwrite or uninstall a foreign file (missing marker)
FOREIGN_CONTENT="[Desktop Entry]
Name=Foreign Entry"
printf '%s\n' "${FOREIGN_CONTENT}" > "${DESKTOP_FILE}"

if HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" >/dev/null 2>&1; then
	fail "install must refuse to overwrite a foreign desktop file"
fi
if [[ "$(cat -- "${DESKTOP_FILE}")" != "${FOREIGN_CONTENT}" ]]; then
	fail "install modified a foreign desktop file"
fi

if HOME="${TEST_HOME}" "${INSTALL_SCRIPT}" --uninstall >/dev/null 2>&1; then
	fail "--uninstall must refuse to remove a foreign desktop file"
fi
if [[ "$(cat -- "${DESKTOP_FILE}")" != "${FOREIGN_CONTENT}" ]]; then
	fail "--uninstall modified or removed a foreign desktop file"
fi

# 6b. Refusal to install when launch.sh is not executable
NONEXEC_REPO="${TMP_ROOT}/nonexec-repo"
NONEXEC_HOME="${TMP_ROOT}/nonexec-home"
mkdir -p -- "${NONEXEC_REPO}/scripts/noesis" "${NONEXEC_REPO}/resources/linux" "${NONEXEC_HOME}"
cp -p -- "${INSTALL_SCRIPT}" "${NONEXEC_REPO}/scripts/noesis/install-desktop-entry.sh"
cp -p -- "${LAUNCH_SCRIPT}" "${NONEXEC_REPO}/scripts/noesis/launch.sh"
cp -- "${ICON_PATH}" "${NONEXEC_REPO}/resources/linux/code.png"
chmod -x -- "${NONEXEC_REPO}/scripts/noesis/launch.sh"

if HOME="${NONEXEC_HOME}" "${NONEXEC_REPO}/scripts/noesis/install-desktop-entry.sh" >/dev/null 2>&1; then
	fail "install must fail when launch.sh is not executable"
fi
if [[ -e "${NONEXEC_HOME}/.local/share/applications/noesis-dev.desktop" ]]; then
	fail "install created desktop file despite non-executable launch.sh"
fi

# 7. Verify launch.sh isolation, portable/shared-data redirection, env handling,
#    arg forwarding, and no --password-store using a stub scripts/code.sh (no Electron).
#    Preserve permissions on launch.sh with cp -p and invoke it directly.
FAKE_REPO="${TMP_ROOT}/fake-repo"
mkdir -p -- "${FAKE_REPO}/scripts/noesis"
cp -p -- "${LAUNCH_SCRIPT}" "${FAKE_REPO}/scripts/noesis/launch.sh"
cat > "${FAKE_REPO}/scripts/code.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf 'PWD=%s\n' "$(pwd -P)"
printf 'PATH=%s\n' "${PATH}"
printf 'VSCODE_SKIP_PRELAUNCH=%s\n' "${VSCODE_SKIP_PRELAUNCH-<unset>}"
printf 'VSCODE_PORTABLE=%s\n' "${VSCODE_PORTABLE-<unset>}"
if [[ -n "${VSCODE_PORTABLE:-}" && -d "${VSCODE_PORTABLE}" ]]; then
	printf 'VSCODE_PORTABLE_EXISTS=yes\n'
else
	printf 'VSCODE_PORTABLE_EXISTS=no\n'
fi
printf 'VSCODE_AGENT_PLUGINS=%s\n' "${VSCODE_AGENT_PLUGINS-<unset>}"
for arg in "$@"; do
	printf 'ARG=%s\n' "${arg}"
done
EOF
chmod +x -- "${FAKE_REPO}/scripts/code.sh"

# Default launch: isolated user-data, extensions, shared-data, and VSCODE_PORTABLE
# (for argv.json, agent-plugins, policy.json); caller's VSCODE_* overrides cleared/replaced
launch_default="$(
	HOME="${TEST_HOME}" \
	VSCODE_SKIP_PRELAUNCH=1 \
	VSCODE_PORTABLE="${TEST_HOME}/.vscode-oss-dev" \
	VSCODE_AGENT_PLUGINS="${TEST_HOME}/.vscode-oss-dev/agent-plugins" \
	NOESIS_SKIP_PRELAUNCH= \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	NOESIS_SHARED_DATA_DIR= \
	NOESIS_NODE_BIN= \
	"${FAKE_REPO}/scripts/noesis/launch.sh" --new-window "/tmp/my workspace"
)"
assert_line_present "${launch_default}" "PWD=${FAKE_REPO}" "launch-default"
assert_line_present "${launch_default}" "VSCODE_SKIP_PRELAUNCH=<unset>" "launch-default"
assert_line_present "${launch_default}" "VSCODE_PORTABLE=${TEST_HOME}/.noesis-dev" "launch-default"
assert_line_present "${launch_default}" "VSCODE_PORTABLE_EXISTS=yes" "launch-default"
assert_line_present "${launch_default}" "VSCODE_AGENT_PLUGINS=<unset>" "launch-default"
assert_line_present "${launch_default}" "ARG=--user-data-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/user-data" "launch-default"
assert_line_present "${launch_default}" "ARG=--extensions-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/extensions" "launch-default"
assert_line_present "${launch_default}" "ARG=--shared-data-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/shared-data" "launch-default"
assert_line_present "${launch_default}" "ARG=--new-window" "launch-default"
assert_line_present "${launch_default}" "ARG=/tmp/my workspace" "launch-default"
assert_not_present "${launch_default}" "--password-store" "launch-default"
assert_no_forbidden_profile_refs "${launch_default}" "launch-default"

# Custom overrides with .../user-data basename: VSCODE_PORTABLE derives parent dir
CUSTOM_NODE_BIN="${TMP_ROOT}/custom-node/bin"
launch_custom="$(
	HOME="${TEST_HOME}" \
	NOESIS_SKIP_PRELAUNCH=1 \
	NOESIS_USER_DATA_DIR="${TMP_ROOT}/custom/user-data" \
	NOESIS_EXTENSIONS_DIR="${TMP_ROOT}/custom/ext" \
	NOESIS_SHARED_DATA_DIR="${TMP_ROOT}/custom/shared" \
	NOESIS_NODE_BIN="${CUSTOM_NODE_BIN}" \
	"${FAKE_REPO}/scripts/noesis/launch.sh" /some/folder
)"
assert_line_present "${launch_custom}" "VSCODE_SKIP_PRELAUNCH=1" "launch-custom"
assert_line_present "${launch_custom}" "VSCODE_PORTABLE=${TMP_ROOT}/custom" "launch-custom"
assert_line_present "${launch_custom}" "VSCODE_PORTABLE_EXISTS=yes" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/custom/user-data" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/custom/ext" "launch-custom"
assert_line_present "${launch_custom}" "ARG=--shared-data-dir" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/custom/shared" "launch-custom"
assert_line_present "${launch_custom}" "ARG=/some/folder" "launch-custom"
if ! grep -Fq -- "PATH=${CUSTOM_NODE_BIN}:" <<< "${launch_custom}"; then
	fail "launch-custom: expected NOESIS_NODE_BIN prepended to PATH"
fi
assert_not_present "${launch_custom}" "--password-store" "launch-custom"
assert_no_forbidden_profile_refs "${launch_custom}" "launch-custom"

# Custom override with arbitrary basename: VSCODE_PORTABLE and shared-data stay inside it
launch_custom_flat="$(
	HOME="${TEST_HOME}" \
	NOESIS_USER_DATA_DIR="${TMP_ROOT}/flat-ud" \
	NOESIS_EXTENSIONS_DIR="${TMP_ROOT}/flat-ext" \
	NOESIS_SHARED_DATA_DIR= \
	"${FAKE_REPO}/scripts/noesis/launch.sh"
)"
assert_line_present "${launch_custom_flat}" "VSCODE_PORTABLE=${TMP_ROOT}/flat-ud" "launch-custom-flat"
assert_line_present "${launch_custom_flat}" "VSCODE_PORTABLE_EXISTS=yes" "launch-custom-flat"
assert_line_present "${launch_custom_flat}" "ARG=${TMP_ROOT}/flat-ud/shared-data" "launch-custom-flat"
assert_no_forbidden_profile_refs "${launch_custom_flat}" "launch-custom-flat"

# Ensure no ~/.vscode* or ~/.config* paths were created in TEST_HOME
shopt -s nullglob
forbidden_paths=("${TEST_HOME}"/.vscode* "${TEST_HOME}"/.config*)
shopt -u nullglob
if (( ${#forbidden_paths[@]} > 0 )); then
	fail "launch or installer created forbidden path(s): ${forbidden_paths[*]}"
fi

printf 'PASS: desktop-entry and launch self-tests passed\n'
