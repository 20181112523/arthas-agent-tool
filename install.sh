#!/usr/bin/env bash
set -euo pipefail

# One-click installer for arthas-agent-tool (macOS / Linux)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.sh | bash

REPO="${ARTHAS_TOOL_REPO:-20181112523/arthas-agent-tool}"
VERSION="${ARTHAS_TOOL_VERSION:-latest}"
INSTALL_DIR="${ARTHAS_TOOL_DIR:-$HOME/.gemini/config/plugins/arthas-agent-tool}"
EXTRA_SKILL_DIR="${ARTHAS_TOOL_SKILL_DIR:-}"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js (>=20) is required but was not found in PATH." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "ERROR: Node.js >= 20 is required (found v$(node -v))." >&2
  exit 1
fi

if [ "$VERSION" = "latest" ]; then
  VERSION="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); if(!d.tag_name) process.exit(1); console.log(d.tag_name);")"
fi

ASSET_NAME="arthas-agent-tool-${VERSION}.tar.gz"
DOWNLOAD_URL="https://github.com/${REPO}/releases/download/${VERSION}/${ASSET_NAME}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo "Downloading ${DOWNLOAD_URL} ..."
curl -fsSL "$DOWNLOAD_URL" -o "${TMP_DIR}/${ASSET_NAME}"

mkdir -p "$INSTALL_DIR"
tar -xzf "${TMP_DIR}/${ASSET_NAME}" -C "$INSTALL_DIR"
chmod +x "${INSTALL_DIR}/dist/arthas-tool.mjs"

ENTRY_PATH="${INSTALL_DIR}/dist/arthas-tool.mjs"

cat > "${INSTALL_DIR}/mcp_config.json" <<EOF
{
  "mcpServers": {
    "arthas-agent-tool": {
      "command": "node",
      "args": ["${ENTRY_PATH}", "mcp"]
    }
  }
}
EOF

if [ -n "$EXTRA_SKILL_DIR" ]; then
  mkdir -p "$EXTRA_SKILL_DIR"
  cp -R "${INSTALL_DIR}/skills/arthas-diagnostics/." "$EXTRA_SKILL_DIR/"
  echo "Copied skill to: ${EXTRA_SKILL_DIR}"
fi

echo ""
echo "Installed arthas-agent-tool ${VERSION} to: ${INSTALL_DIR}"
echo "Verify CLI:"
echo "  node \"${ENTRY_PATH}\" doctor"
echo ""
echo "Generic MCP config snippet (for Cursor / Windsurf / Cline / etc.):"
cat "${INSTALL_DIR}/mcp_config.json"
