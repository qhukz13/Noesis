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

nonexec_err=""
if nonexec_err="$(HOME="${NONEXEC_HOME}" "${NONEXEC_REPO}/scripts/noesis/install-desktop-entry.sh" 2>&1)"; then
	fail "install must fail when launch.sh is not executable"
fi
if ! grep -Fq -- "not executable" <<< "${nonexec_err}"; then
	fail "install failure message for non-executable launch.sh must be clear (got: ${nonexec_err})"
fi
if [[ -e "${NONEXEC_HOME}/.local/share/applications/noesis-dev.desktop" ]]; then
	fail "install created desktop file despite non-executable launch.sh"
fi

# 6c. Desktop-entry string escaping + Exec quoting for literal backslashes, spaces, and quotes
bs1='\'
bs2='\\'
bs4='\\\\'

BS_REPO="${TMP_ROOT}/repo${bs1}slash"
BS_HOME="${TMP_ROOT}/bs-home"
mkdir -p -- "${BS_REPO}/scripts/noesis" "${BS_REPO}/resources/linux" "${BS_HOME}"
cp -p -- "${INSTALL_SCRIPT}" "${BS_REPO}/scripts/noesis/install-desktop-entry.sh"
cp -p -- "${LAUNCH_SCRIPT}" "${BS_REPO}/scripts/noesis/launch.sh"
cp -- "${ICON_PATH}" "${BS_REPO}/resources/linux/code.png"

bs_output="$(HOME="${BS_HOME}" "${BS_REPO}/scripts/noesis/install-desktop-entry.sh" --dry-run)"
assert_line_present "${bs_output}" "Exec=\"${TMP_ROOT}/repo${bs4}slash/scripts/noesis/launch.sh\" %F" "backslash-escape"
assert_line_present "${bs_output}" "Icon=${TMP_ROOT}/repo${bs2}slash/resources/linux/code.png" "backslash-escape"

SPECIAL_REPO="${TMP_ROOT}/repo with \"q\" and ${bs1} bs"
mkdir -p -- "${SPECIAL_REPO}/scripts/noesis" "${SPECIAL_REPO}/resources/linux"
cp -p -- "${INSTALL_SCRIPT}" "${SPECIAL_REPO}/scripts/noesis/install-desktop-entry.sh"
cp -p -- "${LAUNCH_SCRIPT}" "${SPECIAL_REPO}/scripts/noesis/launch.sh"
cp -- "${ICON_PATH}" "${SPECIAL_REPO}/resources/linux/code.png"

special_output="$(HOME="${BS_HOME}" "${SPECIAL_REPO}/scripts/noesis/install-desktop-entry.sh" --dry-run)"
assert_line_present "${special_output}" "Exec=\"${TMP_ROOT}/repo with ${bs2}\"q${bs2}\" and ${bs4} bs/scripts/noesis/launch.sh\" %F" "special-escape"
assert_line_present "${special_output}" "Icon=${TMP_ROOT}/repo with \"q\" and ${bs2} bs/resources/linux/code.png" "special-escape"

# 7. Verify launch.sh isolation, env handling, password-store handling, and arg forwarding
#    using a stub scripts/code.sh in an isolated temporary checkout (no Electron).
#    Preserve permissions on launch.sh with cp -p and invoke it directly.
unset NOESIS_PASSWORD_STORE
FAKE_REPO="${TMP_ROOT}/fake-repo"
mkdir -p -- "${FAKE_REPO}/scripts/noesis"
cp -p -- "${LAUNCH_SCRIPT}" "${FAKE_REPO}/scripts/noesis/launch.sh"
cat > "${FAKE_REPO}/scripts/code.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
printf 'PWD=%s\n' "$(pwd -P)"
printf 'PATH=%s\n' "${PATH}"
printf 'VSCODE_SKIP_PRELAUNCH=%s\n' "${VSCODE_SKIP_PRELAUNCH-<unset>}"
printf 'VSCODE_APPDATA=%s\n' "${VSCODE_APPDATA-<unset>}"
printf 'VSCODE_PORTABLE=%s\n' "${VSCODE_PORTABLE-<unset>}"
printf 'VSCODE_EXTENSIONS=%s\n' "${VSCODE_EXTENSIONS-<unset>}"
for arg in "$@"; do
	printf 'ARG=%s\n' "${arg}"
done
EOF
chmod +x -- "${FAKE_REPO}/scripts/code.sh"

# Default launch: isolated user-data and extensions, VSCODE_SKIP_PRELAUNCH cleared unless NOESIS_SKIP_PRELAUNCH=1,
# and inherited VSCODE_APPDATA / VSCODE_PORTABLE / VSCODE_EXTENSIONS cleared so they cannot override profile dirs
launch_default="$(
	HOME="${TEST_HOME}" \
	VSCODE_SKIP_PRELAUNCH=1 \
	VSCODE_APPDATA="${TEST_HOME}/.config" \
	VSCODE_PORTABLE="${TEST_HOME}/foreign-portable" \
	VSCODE_EXTENSIONS="${TEST_HOME}/foreign-extensions" \
	NOESIS_SKIP_PRELAUNCH= \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	NOESIS_NODE_BIN= \
	"${FAKE_REPO}/scripts/noesis/launch.sh" --new-window "/tmp/my workspace"
)"
assert_line_present "${launch_default}" "PWD=${FAKE_REPO}" "launch-default"
assert_line_present "${launch_default}" "VSCODE_SKIP_PRELAUNCH=<unset>" "launch-default"
assert_line_present "${launch_default}" "VSCODE_APPDATA=<unset>" "launch-default"
assert_line_present "${launch_default}" "VSCODE_PORTABLE=<unset>" "launch-default"
assert_line_present "${launch_default}" "VSCODE_EXTENSIONS=<unset>" "launch-default"
assert_line_present "${launch_default}" "ARG=--user-data-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/user-data" "launch-default"
assert_line_present "${launch_default}" "ARG=--extensions-dir" "launch-default"
assert_line_present "${launch_default}" "ARG=${TEST_HOME}/.noesis-dev/extensions" "launch-default"
assert_line_present "${launch_default}" "ARG=--new-window" "launch-default"
assert_line_present "${launch_default}" "ARG=/tmp/my workspace" "launch-default"
assert_line_present "${launch_default}" "ARG=--password-store=basic" "launch-default"

# Custom overrides: custom dirs, NOESIS_NODE_BIN prepended, NOESIS_SKIP_PRELAUNCH=1
CUSTOM_NODE_BIN="${TMP_ROOT}/custom-node/bin"
launch_custom="$(
	HOME="${TEST_HOME}" \
	VSCODE_APPDATA="${TEST_HOME}/.config" \
	VSCODE_PORTABLE="${TEST_HOME}/foreign-portable" \
	VSCODE_EXTENSIONS="${TEST_HOME}/foreign-extensions" \
	NOESIS_SKIP_PRELAUNCH=1 \
	NOESIS_USER_DATA_DIR="${TMP_ROOT}/ud" \
	NOESIS_EXTENSIONS_DIR="${TMP_ROOT}/ext" \
	NOESIS_NODE_BIN="${CUSTOM_NODE_BIN}" \
	"${FAKE_REPO}/scripts/noesis/launch.sh" /some/folder
)"
assert_line_present "${launch_custom}" "VSCODE_SKIP_PRELAUNCH=1" "launch-custom"
assert_line_present "${launch_custom}" "VSCODE_APPDATA=<unset>" "launch-custom"
assert_line_present "${launch_custom}" "VSCODE_PORTABLE=<unset>" "launch-custom"
assert_line_present "${launch_custom}" "VSCODE_EXTENSIONS=<unset>" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/ud" "launch-custom"
assert_line_present "${launch_custom}" "ARG=${TMP_ROOT}/ext" "launch-custom"
assert_line_present "${launch_custom}" "ARG=/some/folder" "launch-custom"
if ! grep -Fq -- "PATH=${CUSTOM_NODE_BIN}:" <<< "${launch_custom}"; then
	fail "launch-custom: expected NOESIS_NODE_BIN prepended to PATH"
fi
assert_line_present "${launch_custom}" "ARG=--password-store=basic" "launch-custom"

# NOESIS_PASSWORD_STORE=auto and empty string omit --password-store (upstream auto-detection)
launch_ps_auto="$(
	HOME="${TEST_HOME}" \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	NOESIS_PASSWORD_STORE=auto \
	"${FAKE_REPO}/scripts/noesis/launch.sh" /some/folder
)"
assert_not_present "${launch_ps_auto}" "--password-store" "launch-password-store-auto"
assert_line_present "${launch_ps_auto}" "ARG=/some/folder" "launch-password-store-auto"

launch_ps_empty="$(
	HOME="${TEST_HOME}" \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	NOESIS_PASSWORD_STORE="" \
	"${FAKE_REPO}/scripts/noesis/launch.sh" /some/folder
)"
assert_not_present "${launch_ps_empty}" "--password-store" "launch-password-store-empty"
assert_line_present "${launch_ps_empty}" "ARG=/some/folder" "launch-password-store-empty"

# Valid explicit Electron/Chromium password-store backends are forwarded
for ps_value in basic gnome-libsecret kwallet kwallet5 kwallet6; do
	launch_ps="$(
		HOME="${TEST_HOME}" \
		NOESIS_USER_DATA_DIR= \
		NOESIS_EXTENSIONS_DIR= \
		NOESIS_PASSWORD_STORE="${ps_value}" \
		"${FAKE_REPO}/scripts/noesis/launch.sh" /some/folder
	)"
	assert_line_present "${launch_ps}" "ARG=--password-store=${ps_value}" "launch-password-store-${ps_value}"
	assert_line_present "${launch_ps}" "ARG=/some/folder" "launch-password-store-${ps_value}"
done

# Invalid NOESIS_PASSWORD_STORE values are rejected
for bad_ps in bogus gnome gnome-keyring basic_text "basic "; do
	bad_ps_err=""
	if bad_ps_err="$(HOME="${TEST_HOME}" NOESIS_PASSWORD_STORE="${bad_ps}" "${FAKE_REPO}/scripts/noesis/launch.sh" 2>&1)"; then
		fail "launch.sh must reject invalid NOESIS_PASSWORD_STORE=${bad_ps}"
	fi
	if ! grep -Fq -- "NOESIS_PASSWORD_STORE" <<< "${bad_ps_err}"; then
		fail "expected error mentioning NOESIS_PASSWORD_STORE for invalid value '${bad_ps}' (got: ${bad_ps_err})"
	fi
done

# Reject duplicate/conflicting profile flags forwarded on the command line
dup_err=""
if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" --user-data-dir "${TEST_HOME}/.config/Code" 2>&1)"; then
	fail "launch.sh must reject --user-data-dir argument"
fi
if ! grep -Fq -- "NOESIS_USER_DATA_DIR" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_USER_DATA_DIR (got: ${dup_err})"
fi

if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" "--user-data-dir=${TEST_HOME}/.config/Code" 2>&1)"; then
	fail "launch.sh must reject --user-data-dir= argument"
fi
if ! grep -Fq -- "NOESIS_USER_DATA_DIR" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_USER_DATA_DIR for = form (got: ${dup_err})"
fi

if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" --extensions-dir "${TEST_HOME}/.vscode/extensions" 2>&1)"; then
	fail "launch.sh must reject --extensions-dir argument"
fi
if ! grep -Fq -- "NOESIS_EXTENSIONS_DIR" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_EXTENSIONS_DIR (got: ${dup_err})"
fi

if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" "--extensions-dir=${TEST_HOME}/.vscode/extensions" 2>&1)"; then
	fail "launch.sh must reject --extensions-dir= argument"
fi
if ! grep -Fq -- "NOESIS_EXTENSIONS_DIR" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_EXTENSIONS_DIR for = form (got: ${dup_err})"
fi

if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" --extensionHomePath "${TEST_HOME}/.vscode/extensions" 2>&1)"; then
	fail "launch.sh must reject --extensionHomePath deprecated alias"
fi

if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" --password-store basic 2>&1)"; then
	fail "launch.sh must reject --password-store argument"
fi
if ! grep -Fq -- "NOESIS_PASSWORD_STORE" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_PASSWORD_STORE (got: ${dup_err})"
fi

if dup_err="$(HOME="${TEST_HOME}" "${FAKE_REPO}/scripts/noesis/launch.sh" --password-store=gnome-libsecret 2>&1)"; then
	fail "launch.sh must reject --password-store= argument"
fi
if ! grep -Fq -- "NOESIS_PASSWORD_STORE" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_PASSWORD_STORE for = form (got: ${dup_err})"
fi

if dup_err="$(HOME="${TEST_HOME}" NOESIS_PASSWORD_STORE=auto "${FAKE_REPO}/scripts/noesis/launch.sh" --password-store=basic 2>&1)"; then
	fail "launch.sh must reject --password-store= argument even when NOESIS_PASSWORD_STORE=auto"
fi
if ! grep -Fq -- "NOESIS_PASSWORD_STORE" <<< "${dup_err}"; then
	fail "expected guidance to use NOESIS_PASSWORD_STORE when NOESIS_PASSWORD_STORE=auto (got: ${dup_err})"
fi

# Arguments after -- are positional and must still be forwarded untouched
launch_after_dash="$(
	HOME="${TEST_HOME}" \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	"${FAKE_REPO}/scripts/noesis/launch.sh" -- --user-data-dir --password-store
)"
assert_line_present "${launch_after_dash}" "ARG=--" "launch-after-dash"
assert_line_present "${launch_after_dash}" "ARG=--user-data-dir" "launch-after-dash"
assert_line_present "${launch_after_dash}" "ARG=--password-store" "launch-after-dash"
assert_line_present "${launch_after_dash}" "ARG=--password-store=basic" "launch-after-dash"
assert_line_present "${launch_after_dash}" "ARG=${TEST_HOME}/.noesis-dev/user-data" "launch-after-dash"

# 8. Regression: launch.sh from a checkout path containing spaces.
#    Upstream scripts/code.sh:9 uses unquoted `readlink -f $0`, so executing it
#    via an absolute path containing spaces breaks ROOT resolution.
SPACED_REPO="${TMP_ROOT}/noesis checkout with spaces"
mkdir -p -- "${SPACED_REPO}/scripts/noesis"
cp -p -- "${LAUNCH_SCRIPT}" "${SPACED_REPO}/scripts/noesis/launch.sh"
cat > "${SPACED_REPO}/scripts/code.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
# Deliberately unquoted $0 to reproduce upstream scripts/code.sh:9
ROOT=$(dirname "$(dirname "$(readlink -f $0)")")
printf 'ROOT=%s\n' "${ROOT}"
printf 'ARGC=%d\n' "$#"
for arg in "$@"; do
	printf 'ARG=%s\n' "${arg}"
done
EOF
chmod +x -- "${SPACED_REPO}/scripts/code.sh"

spaced_output="$(
	cd -- "${TMP_ROOT}"
	HOME="${TEST_HOME}" \
	NOESIS_SKIP_PRELAUNCH= \
	NOESIS_USER_DATA_DIR= \
	NOESIS_EXTENSIONS_DIR= \
	NOESIS_NODE_BIN= \
	"${SPACED_REPO}/scripts/noesis/launch.sh" --new-window "/tmp/spaced target"
)"
expected_spaced_output="$(printf '%s\n' \
	"ROOT=${SPACED_REPO}" \
	"ARGC=7" \
	"ARG=--user-data-dir" \
	"ARG=${TEST_HOME}/.noesis-dev/user-data" \
	"ARG=--extensions-dir" \
	"ARG=${TEST_HOME}/.noesis-dev/extensions" \
	"ARG=--password-store=basic" \
	"ARG=--new-window" \
	"ARG=/tmp/spaced target")"
if [[ "${spaced_output}" != "${expected_spaced_output}" ]]; then
	fail "spaced-checkout: unexpected ROOT or arguments:
expected:
${expected_spaced_output}
actual:
${spaced_output}"
fi

# Executability check on scripts/code.sh must still hold
chmod -x -- "${SPACED_REPO}/scripts/code.sh"
nonexec_code_err=""
if nonexec_code_err="$(HOME="${TEST_HOME}" "${SPACED_REPO}/scripts/noesis/launch.sh" 2>&1)"; then
	fail "spaced-checkout: launch.sh must fail when scripts/code.sh is not executable"
fi
if ! grep -Fq -- "missing executable" <<< "${nonexec_code_err}"; then
	fail "spaced-checkout: expected missing executable error (got: ${nonexec_code_err})"
fi

# Ensure no ~/.vscode* or ~/.config* paths were created in TEST_HOME
shopt -s nullglob
forbidden_paths=("${TEST_HOME}"/.vscode* "${TEST_HOME}"/.config*)
shopt -u nullglob
if (( ${#forbidden_paths[@]} > 0 )); then
	fail "launch or installer created forbidden path(s): ${forbidden_paths[*]}"
fi

printf 'PASS: desktop-entry and launch self-tests passed\n'
