#!/usr/bin/env sh
set -eu

MANIFEST_URL="${SCRIPTDECK_MANIFEST_URL:-https://github.com/arashi-dev/scriptdeck/releases/latest/download/latest.json}"
SCRIPTDECK_HOME="${SCRIPTDECK_HOME:-$HOME/.scriptdeck}"

log() {
  printf '%s\n' "$*"
}

fail() {
  printf '\033[31m[scriptdeck install error]\033[0m %s\n' "$*" >&2
  exit 1
}

# 1. Verify Node.js >= 18
if ! command -v node >/dev/null 2>&1; then
  fail "Node.js >= 18 is required but was not found on PATH. Install Node.js 18+ from https://nodejs.org/ and retry."
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]" 2>/dev/null || echo "0")
if [ "$NODE_MAJOR" -lt 18 ] 2>/dev/null; then
  NODE_VER=$(node -v 2>/dev/null || echo "unknown")
  fail "Node.js >= 18 is required (detected $NODE_VER). Please upgrade Node.js and retry."
fi
NODE_BIN=$(command -v node)

# 2. Resolve OS / Architecture platform key
OS_NAME=$(uname -s | tr '[:upper:]' '[:lower:]')
ARCH_NAME=$(uname -m)

case "$OS_NAME" in
  darwin) PLAT_OS="darwin" ;;
  linux)  PLAT_OS="linux" ;;
  *)      fail "Unsupported OS '$OS_NAME' for install.sh. On Windows use install.ps1." ;;
esac

case "$ARCH_NAME" in
  x86_64|amd64)   PLAT_ARCH="x64" ;;
  arm64|aarch64)  PLAT_ARCH="arm64" ;;
  *)              fail "Unsupported architecture '$ARCH_NAME'." ;;
esac

PLATFORM_KEY="${PLAT_OS}-${PLAT_ARCH}"
log "[scriptdeck] Installing (${PLATFORM_KEY}) -> ${SCRIPTDECK_HOME}"

TMP_DIR=$(mktemp -d 2>/dev/null || mktemp -d -t 'scriptdeck-install')
cleanup() {
  rm -rf "$TMP_DIR" >/dev/null 2>&1 || true
}
trap cleanup EXIT INT TERM

MANIFEST_FILE="$TMP_DIR/latest.json"
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$MANIFEST_URL" -o "$MANIFEST_FILE" || fail "Failed to download manifest from $MANIFEST_URL"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$MANIFEST_FILE" "$MANIFEST_URL" || fail "Failed to download manifest from $MANIFEST_URL"
else
  node -e "
    const fs = require('fs');
    fetch(process.argv[1]).then(async r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      fs.writeFileSync(process.argv[2], Buffer.from(await r.arrayBuffer()));
    }).catch(e => { console.error(e.message); process.exit(1); });
  " "$MANIFEST_URL" "$MANIFEST_FILE" || fail "Failed to download manifest from $MANIFEST_URL"
fi

META=$(node -e "
  const fs = require('fs');
  const m = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
  const key = process.argv[2];
  const asset = m.platforms && m.platforms[key];
  if (!asset || !asset.url || !asset.sha256) {
    console.error('No release archive found for ' + key);
    process.exit(1);
  }
  console.log(String(m.version).replace(/^v/i, '') + '|' + asset.url + '|' + asset.sha256);
" "$MANIFEST_FILE" "$PLATFORM_KEY")

VERSION=$(printf '%s' "$META" | cut -d'|' -f1)
ARCHIVE_URL=$(printf '%s' "$META" | cut -d'|' -f2)
EXPECTED_SHA=$(printf '%s' "$META" | cut -d'|' -f3)

ARCHIVE_FILE="$TMP_DIR/scriptdeck-${VERSION}-${PLATFORM_KEY}.tar.gz"
log "[scriptdeck] Downloading v${VERSION}..."
if command -v curl >/dev/null 2>&1; then
  curl -fsSL "$ARCHIVE_URL" -o "$ARCHIVE_FILE" || fail "Failed to download archive $ARCHIVE_URL"
elif command -v wget >/dev/null 2>&1; then
  wget -qO "$ARCHIVE_FILE" "$ARCHIVE_URL" || fail "Failed to download archive $ARCHIVE_URL"
else
  node -e "
    const fs = require('fs');
    fetch(process.argv[1]).then(async r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      fs.writeFileSync(process.argv[2], Buffer.from(await r.arrayBuffer()));
    }).catch(e => { console.error(e.message); process.exit(1); });
  " "$ARCHIVE_URL" "$ARCHIVE_FILE" || fail "Failed to download archive $ARCHIVE_URL"
fi

# 3. Verify SHA-256 checksum
ACTUAL_SHA=$(node -e "
  const fs = require('fs'), crypto = require('crypto');
  const h = crypto.createHash('sha256').update(fs.readFileSync(process.argv[1])).digest('hex');
  process.stdout.write(h.toLowerCase());
" "$ARCHIVE_FILE")

EXPECTED_LOWER=$(printf '%s' "$EXPECTED_SHA" | tr '[:upper:]' '[:lower:]')
if [ "$ACTUAL_SHA" != "$EXPECTED_LOWER" ]; then
  fail "SHA-256 mismatch! Expected $EXPECTED_LOWER, got $ACTUAL_SHA"
fi
log "[scriptdeck] Verified v${VERSION} archive (SHA-256)."

# 4. Stage versioned runtime
VERSIONS_DIR="$SCRIPTDECK_HOME/versions"
STAGING_DIR="$VERSIONS_DIR/.staging-${VERSION}-$$"
TARGET_DIR="$VERSIONS_DIR/${VERSION}"
mkdir -p "$STAGING_DIR"

tar -xzf "$ARCHIVE_FILE" -C "$STAGING_DIR" || fail "Failed to extract $ARCHIVE_FILE"

if [ ! -f "$STAGING_DIR/runtime-manifest.json" ]; then
  node -e "
    const fs = require('fs');
    fs.writeFileSync(process.argv[1], JSON.stringify({ version: process.argv[2], installedAt: new Date().toISOString() }, null, 2));
  " "$STAGING_DIR/runtime-manifest.json" "$VERSION"
fi

rm -rf "$TARGET_DIR"
mv "$STAGING_DIR" "$TARGET_DIR"

# 5. Add ~/.scriptdeck/bin to user shell PATH profiles
BIN_DIR="$SCRIPTDECK_HOME/bin"
mkdir -p "$BIN_DIR"
PATH_EXPORT='export PATH="$HOME/.scriptdeck/bin:$PATH"'
START_MARK='# >>> scriptdeck PATH >>>'
END_MARK='# <<< scriptdeck PATH <<<'

PATH_UPDATED=0
update_profile() {
  PROFILE_FILE="$1"
  if [ -f "$PROFILE_FILE" ]; then
    if grep -q "$START_MARK" "$PROFILE_FILE" 2>/dev/null; then
      return 0
    fi
  fi
  printf '\n%s\n%s\n%s\n' "$START_MARK" "$PATH_EXPORT" "$END_MARK" >> "$PROFILE_FILE"
  PATH_UPDATED=1
}

CHECKED_PROFILE=0
for rc in "$HOME/.zshrc" "$HOME/.bashrc" "$HOME/.bash_profile"; do
  if [ -f "$rc" ]; then
    update_profile "$rc"
    CHECKED_PROFILE=1
  fi
done
if [ "$CHECKED_PROFILE" -eq 0 ]; then
  update_profile "$HOME/.profile"
fi

export PATH="$BIN_DIR:$PATH"
export SCRIPTDECK_HOME
export SCRIPTDECK_INSTALLER_SOURCE="sh"
export SCRIPTDECK_PATH_UPDATED="$PATH_UPDATED"

# 6. Run staged setup-agent.js forwarding installer CLI args
SETUP_SCRIPT="$TARGET_DIR/scripts/setup-agent.js"
if [ ! -f "$SETUP_SCRIPT" ]; then
  fail "Staged setup script not found at $SETUP_SCRIPT"
fi

if [ ! -t 0 ] && [ -t 1 ] && [ -r /dev/tty ]; then
  "$NODE_BIN" "$SETUP_SCRIPT" "$@" < /dev/tty
else
  "$NODE_BIN" "$SETUP_SCRIPT" "$@"
fi
