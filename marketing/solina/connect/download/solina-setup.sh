#!/bin/sh
# Solina bridge — setup for macOS and Linux.
#
#   sh solina-setup.sh              connect this computer
#   sh solina-setup.sh --dir ~/src  allow one more folder
#   sh solina-setup.sh --reset      forget this computer and pair again
#
# Downloads a private copy of Node (about 30 MB, once) into ~/.solina, puts the bridge
# beside it, writes a launcher, and starts the pairing. Nothing is installed system-wide,
# nothing needs sudo, and nothing outside ~/.solina is written.

set -e

ROOT="$HOME/.solina"
APP="$ROOT/app"
NODE="$ROOT/node"
VER="v26.15.0"
RAW="https://raw.githubusercontent.com/eslammohamedk123450-netizen/smsm-ai/release/v1/bridge"

say() { printf '   %s\n' "$1"; }
fail() { printf '\n   %s\n\n' "$1"; exit 1; }

echo ""
echo "   Solina  /  solina.suly.cloud"
echo "   -----------------------------"
echo ""

case "$(uname -s)" in
  Darwin) PLAT="darwin" ;;
  Linux)  PLAT="linux" ;;
  *) fail "This script is for macOS and Linux. On Windows, run solina-setup.bat." ;;
esac
case "$(uname -m)" in
  x86_64|amd64)  CPU="x64" ;;
  arm64|aarch64) CPU="arm64" ;;
  *) fail "Unsupported processor: $(uname -m)" ;;
esac
PKG="$PLAT-$CPU"

command -v curl >/dev/null 2>&1 || fail "curl is required and was not found."

mkdir -p "$APP/lib"

say "[1/4] Getting the program..."
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
if [ -f "$HERE/app/solina-bridge.mjs" ]; then
  cp "$HERE/app/solina-bridge.mjs" "$APP/solina-bridge.mjs"
  cp "$HERE/app/lib/exec.mjs" "$APP/lib/exec.mjs"
  cp "$HERE/app/policy.json" "$APP/policy.json"
else
  curl -fL --retry 3 -sS -o "$APP/solina-bridge.mjs" "$RAW/solina-bridge.mjs" || fail "The download failed. Check the connection and run this again."
  curl -fL --retry 3 -sS -o "$APP/lib/exec.mjs" "$RAW/lib/exec.mjs" || fail "The download failed. Check the connection and run this again."
  curl -fL --retry 3 -sS -o "$APP/policy.json" "$RAW/policy.json" || fail "The download failed. Check the connection and run this again."
fi

say "[2/4] Checking the Node runtime..."
NEED_NODE=1
if [ -x "$NODE/bin/node" ]; then NEED_NODE=0; fi
if [ "$NEED_NODE" = "1" ] && command -v node >/dev/null 2>&1; then
  MAJOR=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  if [ "$MAJOR" -ge 18 ]; then
    NEED_NODE=0
    NODE_BIN=$(command -v node)
    say "         using the Node already installed: $NODE_BIN"
  fi
fi

if [ "$NEED_NODE" = "1" ]; then
  TARBALL="$ROOT/node-$PKG.tar.gz"
  say "         downloading Node $VER ($PKG), about 30 MB, one time only"
  curl -fL --retry 3 -sS -o "$TARBALL" "https://nodejs.org/dist/$VER/node-$VER-$PKG.tar.gz" \
    || fail "The Node download failed. Check the connection and run this again."
  say "         unpacking"
  rm -rf "$ROOT/tmp"
  mkdir -p "$ROOT/tmp"
  tar -xzf "$TARBALL" -C "$ROOT/tmp" || fail "Could not unpack Node."
  rm -rf "$NODE"
  mv "$ROOT/tmp/node-$VER-$PKG" "$NODE"
  rm -rf "$ROOT/tmp" "$TARBALL"
  [ -x "$NODE/bin/node" ] || fail "Node did not unpack as expected."
  NODE_BIN="$NODE/bin/node"
fi

say "[3/4] Making the launcher..."
LAUNCH="$ROOT/solina"
{
  echo '#!/bin/sh'
  echo "exec \"$NODE_BIN\" \"$APP/solina-bridge.mjs\" \"\$@\""
} > "$LAUNCH"
chmod +x "$LAUNCH"

say "[4/4] Done."
if [ -d "$HOME/.local/bin" ]; then
  ln -sf "$LAUNCH" "$HOME/.local/bin/solina" 2>/dev/null && say "         a 'solina' command is in ~/.local/bin"
fi
echo ""
echo "   Starting Solina now."
echo "   Keep this window open: closing it disconnects this computer."
echo "   To start it again later: $LAUNCH"
echo ""
exec "$LAUNCH" "$@"
