#!/usr/bin/env bash
set -euo pipefail

# Interactive one-click installer for arthas-agent-tool (macOS / Linux)
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.sh | bash

REPO="${ARTHAS_TOOL_REPO:-20181112523/arthas-agent-tool}"
VERSION="${ARTHAS_TOOL_VERSION:-latest}"
CORE_DIR="${ARTHAS_TOOL_HOME:-$HOME/.arthas-agent-tool}"
README_URL="https://github.com/${REPO}#readme"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js (>=20) is required but was not found in PATH." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "ERROR: Node.js >= 20 is required (found $(node -v))." >&2
  exit 1
fi

# --- 1. Scan installed Agents ---
HAS_ANTIGRAVITY=0
HAS_CODEX=0
HAS_CLAUDE=0

if [ -d "$HOME/.gemini/config" ] || [ -d "$HOME/.gemini" ]; then
  HAS_ANTIGRAVITY=1
fi
if [ -d "$HOME/.codex" ] || command -v codex >/dev/null 2>&1; then
  HAS_CODEX=1
fi
if [ -d "$HOME/.claude" ] || command -v claude >/dev/null 2>&1; then
  HAS_CLAUDE=1
fi

status_label() {
  if [ "$1" -eq 1 ]; then
    echo "[已检测到]"
  else
    echo "[未检测到]"
  fi
}

echo ""
echo "=== arthas-agent-tool 安装向导 ==="
echo "本机 Agent 检测结果："
echo "  1) Antigravity   $(status_label "$HAS_ANTIGRAVITY")"
echo "  2) Codex         $(status_label "$HAS_CODEX")"
echo "  3) Claude Code   $(status_label "$HAS_CLAUDE")"
echo "  4) 全局 CLI 命令 (安装 arthas-tool 到 ~/.local/bin)"
echo ""

if [ "$HAS_ANTIGRAVITY" -eq 0 ] && [ "$HAS_CODEX" -eq 0 ] && [ "$HAS_CLAUDE" -eq 0 ]; then
  echo "[提示] 本机未检测到 Antigravity / Codex / Claude Code。"
  echo "       如果你使用其他通用 Agent（Cursor / Windsurf / Cline / OpenCode 等），"
  echo "       请参考 README 中的「通用 Agent 客户端」配置方式："
  echo "       ${README_URL}"
  echo ""
fi

# --- 2. Interactive selection (or env override ARTHAS_TOOL_TARGETS) ---
SELECTED="${ARTHAS_TOOL_TARGETS:-}"
if [ -z "$SELECTED" ]; then
  DEFAULT_CHOICES=""
  [ "$HAS_ANTIGRAVITY" -eq 1 ] && DEFAULT_CHOICES="${DEFAULT_CHOICES}1,"
  [ "$HAS_CODEX" -eq 1 ] && DEFAULT_CHOICES="${DEFAULT_CHOICES}2,"
  [ "$HAS_CLAUDE" -eq 1 ] && DEFAULT_CHOICES="${DEFAULT_CHOICES}3,"
  DEFAULT_CHOICES="${DEFAULT_CHOICES}4"

  echo "请输入要安装的编号（多选用逗号分隔，例如 1,4；输入 all 安装全部；直接回车使用默认: ${DEFAULT_CHOICES}）："
  if [ -r /dev/tty ]; then
    printf "> " > /dev/tty
    IFS= read -r SELECTED < /dev/tty || true
  else
    SELECTED="$DEFAULT_CHOICES"
  fi
  SELECTED="${SELECTED:-$DEFAULT_CHOICES}"
fi

INSTALL_ANTIGRAVITY=0
INSTALL_CODEX=0
INSTALL_CLAUDE=0
INSTALL_CLI=0

SELECTED_LOWER="$(printf '%s' "$SELECTED" | tr '[:upper:]' '[:lower:]' | tr -d ' ')"
if [ "$SELECTED_LOWER" = "all" ]; then
  INSTALL_ANTIGRAVITY=1
  INSTALL_CODEX=1
  INSTALL_CLAUDE=1
  INSTALL_CLI=1
else
  IFS=',' read -r -a PARTS <<< "$SELECTED_LOWER"
  for part in "${PARTS[@]}"; do
    case "$part" in
      1|antigravity) INSTALL_ANTIGRAVITY=1 ;;
      2|codex)       INSTALL_CODEX=1 ;;
      3|claude|claudecode) INSTALL_CLAUDE=1 ;;
      4|cli)         INSTALL_CLI=1 ;;
      "") ;;
      *) echo "[警告] 忽略未知选项: $part" ;;
    esac
  done
fi

if [ "$INSTALL_ANTIGRAVITY" -eq 0 ] && [ "$INSTALL_CODEX" -eq 0 ] && [ "$INSTALL_CLAUDE" -eq 0 ] && [ "$INSTALL_CLI" -eq 0 ]; then
  echo "未选择任何安装项，已退出。"
  echo "通用 Agent 配置方式请参考 README：${README_URL}"
  exit 0
fi

# Warn if user explicitly selected an undetected Agent
if [ "$INSTALL_ANTIGRAVITY" -eq 1 ] && [ "$HAS_ANTIGRAVITY" -eq 0 ]; then
  echo "[提示] 未检测到 Antigravity，仍将为你写入其插件目录（通用 Agent 配置方式请看 README：${README_URL}）。"
fi
if [ "$INSTALL_CODEX" -eq 1 ] && [ "$HAS_CODEX" -eq 0 ]; then
  echo "[提示] 未检测到 Codex，仍将为你安装 Skill 并输出 Codex 配置指引（通用 Agent 配置方式请看 README：${README_URL}）。"
fi
if [ "$INSTALL_CLAUDE" -eq 1 ] && [ "$HAS_CLAUDE" -eq 0 ]; then
  echo "[提示] 未检测到 Claude Code，仍将为你安装 Skill 并输出 Claude Code 配置指引（通用 Agent 配置方式请看 README：${README_URL}）。"
fi

# --- 3. Download release archive ---
if [ "$VERSION" = "latest" ]; then
  VERSION="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" | node -e "const d = JSON.parse(require('fs').readFileSync(0,'utf8')); if(!d.tag_name) process.exit(1); console.log(d.tag_name);")"
fi

ASSET_NAME="arthas-agent-tool-${VERSION}.tar.gz"
DOWNLOAD_URL="https://github.com/${REPO}/releases/download/${VERSION}/${ASSET_NAME}"

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo ""
echo "正在下载 ${DOWNLOAD_URL} ..."
curl -fsSL "$DOWNLOAD_URL" -o "${TMP_DIR}/${ASSET_NAME}"

mkdir -p "$CORE_DIR"
tar -xzf "${TMP_DIR}/${ASSET_NAME}" -C "$CORE_DIR"
chmod +x "${CORE_DIR}/dist/arthas-tool.mjs"
CORE_ENTRY="${CORE_DIR}/dist/arthas-tool.mjs"

# --- 4. Apply selected targets ---
if [ "$INSTALL_ANTIGRAVITY" -eq 1 ]; then
  AGY_DIR="$HOME/.gemini/config/plugins/arthas-agent-tool"
  mkdir -p "$AGY_DIR"
  tar -xzf "${TMP_DIR}/${ASSET_NAME}" -C "$AGY_DIR"
  chmod +x "${AGY_DIR}/dist/arthas-tool.mjs"
  cat > "${AGY_DIR}/mcp_config.json" <<EOF
{
  "mcpServers": {
    "arthas-agent-tool": {
      "command": "node",
      "args": ["${AGY_DIR}/dist/arthas-tool.mjs", "mcp"]
    }
  }
}
EOF
  echo "[完成] Antigravity 插件已安装到: ${AGY_DIR}"
fi

if [ "$INSTALL_CODEX" -eq 1 ]; then
  CODEX_SKILL_DIR="$HOME/.agents/skills/arthas-diagnostics"
  mkdir -p "$CODEX_SKILL_DIR"
  cp -R "${CORE_DIR}/skills/arthas-diagnostics/." "$CODEX_SKILL_DIR/"
  echo "[完成] Codex Skill 已安装到: ${CODEX_SKILL_DIR}"
  echo "       如需在 Codex 中添加 MCP，可将以下配置加入 ~/.codex/config.toml 或 mcp.json："
  echo "       command = \"node\", args = [\"${CORE_ENTRY}\", \"mcp\"]"
fi

if [ "$INSTALL_CLAUDE" -eq 1 ]; then
  CLAUDE_SKILL_DIR="$HOME/.claude/skills/arthas-diagnostics"
  mkdir -p "$CLAUDE_SKILL_DIR"
  cp -R "${CORE_DIR}/skills/arthas-diagnostics/." "$CLAUDE_SKILL_DIR/"
  echo "[完成] Claude Code Skill 已安装到: ${CLAUDE_SKILL_DIR}"
  if command -v claude >/dev/null 2>&1; then
    echo "       可执行以下命令注册 MCP："
    echo "       claude mcp add arthas-agent-tool -- node \"${CORE_ENTRY}\" mcp"
  else
    echo "       Claude Code MCP 配置：command=\"node\", args=[\"${CORE_ENTRY}\", \"mcp\"]"
  fi
fi

if [ "$INSTALL_CLI" -eq 1 ]; then
  BIN_DIR="$HOME/.local/bin"
  mkdir -p "$BIN_DIR"
  cat > "${BIN_DIR}/arthas-tool" <<EOF
#!/usr/bin/env bash
exec node "${CORE_ENTRY}" "\$@"
EOF
  chmod +x "${BIN_DIR}/arthas-tool"
  echo "[完成] 全局 CLI 已安装到: ${BIN_DIR}/arthas-tool"
  case ":$PATH:" in
    *":${BIN_DIR}:"*) ;;
    *) echo "       [提示] 请确保 ${BIN_DIR} 在你的 PATH 中，例如：export PATH=\"\$HOME/.local/bin:\$PATH\"" ;;
  esac
fi

echo ""
echo "=== 安装完成（${VERSION}） ==="
echo "核心产物路径: ${CORE_ENTRY}"
echo "环境自检命令: node \"${CORE_ENTRY}\" doctor"
echo "其他通用 Agent 配置方式请参考 README: ${README_URL}"
