# arthas-agent-tool

面向 AI Agent 与开发者的跨平台 Java 运行时诊断工具兼插件（CLI 命令名：`arthas-tool`），基于 **Arthas 4.3.6 HTTP API** 构建。

- **零运行时依赖**：TypeScript + Node.js (`>= 20`, ESM)，`esbuild` 打包为单文件未压缩产物 `dist/arthas-tool.mjs`。
- **一包三用**：同一入口同时提供 **CLI 命令行**、**stdio MCP Server** 与 **Skill 排查知识库**（内置 5 套 SOP）。
- **默认只读护栏**：硬拦截高危写命令，对流式命令强制注入 `-n` / `-x` / 超时自动中断与输出截断，防止线上误操作或撑爆 LLM 上下文。
- **全场景适配**：支持 Antigravity / Codex / Claude Code 插件一键接入，也支持任意客户端独立配置 MCP 与 Skill。

---

## 目录

- [1. 免克隆一键安装（终端用户推荐）](#1-免克隆一键安装终端用户推荐)
- [2. 从源码构建（开发者）](#2-从源码构建开发者)
- [3. 场景一：作为 CLI 工具在终端使用](#3-场景一作为-cli-工具在终端使用)
- [4. 场景二：作为插件一键安装（支持插件的 Agent）](#4-场景二作为插件一键安装支持插件的-agent)
- [5. 场景三：独立配置 MCP / Skill（通用 Agent 客户端）](#5-场景三独立配置-mcp--skill通用-agent-客户端)
- [6. 能力清单：MCP 工具与 Skill SOP](#6-能力清单mcp-工具与-skill-sop)
- [7. 安全与上下文护栏](#7-安全与上下文护栏)
- [8. Arthas 4.3.6 自动下载与内网离线配置](#8-arthas-436-自动下载与内网离线配置)
- [9. 常见问题与排错（FAQ）](#9-常见问题与排错faq)
- [10. 发布流水线与项目结构](#10-发布流水线与项目结构)

---

## 1. 免克隆一键安装（终端用户推荐）

不想克隆代码仓库时，可以直接通过**一键安装脚本**（拉取 GitHub Releases 预构建产物）或 **npm** 安装。

> **环境要求**：Node.js `>= 20.0.0` + JDK（含 `java` 与 `jps`，兼容 JDK 8 ~ JDK 25）。

### 方式 A：跨平台一键安装脚本（从 GitHub Releases 下载）

脚本会自动下载预打包产物、安装到本机插件目录（默认 `~/.gemini/config/plugins/arthas-agent-tool`）、生成带绝对路径的 `mcp_config.json`，并打印可直接粘贴到任意 MCP 客户端的配置片段：

**macOS / Linux**：

```bash
curl -fsSL https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.sh | bash
```

**Windows PowerShell**：

```powershell
irm https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.ps1 | iex
```

支持的可选环境变量：
- `ARTHAS_TOOL_VERSION`：指定版本（如 `v0.1.0`，默认 `latest`）
- `ARTHAS_TOOL_DIR`：自定义安装目录（默认 `~/.gemini/config/plugins/arthas-agent-tool`）
- `ARTHAS_TOOL_SKILL_DIR`：额外同步一份 Skill 的目标目录（例如 `~/.agents/skills/arthas-diagnostics`）

### 方式 B：通过 npm 安装（仓库发布到 npm 后可用）

```bash
# 全局安装 CLI（直接获得 arthas-tool 命令）
npm install -g arthas-agent-tool

# 或零安装直接运行
npx -y arthas-agent-tool doctor
```

---

## 2. 从源码构建（开发者）

克隆或进入仓库后，安装开发依赖并构建：

```bash
npm install
npm run build
```

构建后会在 `dist/arthas-tool.mjs` 生成单文件可执行产物，并自动同步 Antigravity / Codex / Claude Code 多平台清单。

---

## 3. 场景一：作为 CLI 工具在终端使用

### 方式 A：直接通过 `node` 运行（免安装）

```bash
node dist/arthas-tool.mjs doctor
node dist/arthas-tool.mjs ps
```

### 方式 B：注册为全局 `arthas-tool` 命令（推荐）

在仓库根目录执行一次 `npm link`，npm 会根据 `package.json` 的 `bin` 字段在全局 PATH 中注册 `arthas-tool` 命令：

```bash
npm link

# 之后可在任意目录直接使用
arthas-tool doctor
arthas-tool ps
```

**不再需要全局命令时卸载**：

```bash
npm unlink -g arthas-agent-tool
```

> 卸载仅移除全局 PATH 中的启动垫片（如 Windows 的 `arthas-tool.cmd` / `arthas-tool.ps1`），不会删除本地仓库代码或 `dist/arthas-tool.mjs`。可通过 `where.exe arthas-tool`（Windows）或 `which arthas-tool`（macOS/Linux）确认已清除。

### CLI 子命令速查

| 子命令 | 说明 | 示例 |
| :--- | :--- | :--- |
| `doctor` | 检查 Node、Java、`jps`、Arthas 缓存、8563 端口与镜像网络 | `arthas-tool doctor --no-network` |
| `ps` | 列出本机 JVM 进程与 PID（支持 `-v` 看启动参数、`--json`） | `arthas-tool ps -v` |
| `attach <pid>` | 静默挂载 Arthas 4.3.6 到本地 HTTP API（`127.0.0.1:8563`） | `arthas-tool attach 12345` |
| `exec <cmd...>` | 非交互式执行单条 Arthas 命令（默认只读护栏生效） | `arthas-tool exec "thread -n 3"` |
| `install` | 一键安装为本机 Antigravity 插件 | `arthas-tool install` |
| `mcp` | 以 JSON-RPC 2.0 over stdio 模式启动 MCP Server | `arthas-tool mcp` |

常用附加参数：
- `--host <ip>` / `--port <port>`：指定 Arthas HTTP API 地址（默认 `127.0.0.1:8563`）
- `--timeout <ms>`：命令超时时间（默认 `15000`，上限 `120000`）
- `--max-chars <n>`：最大输出字符数（默认 `8000`）
- `--allow-unsafe`：显式放行高危命令（仅 CLI `exec` 支持）
- `--json`：以 JSON 格式输出结果，方便脚本解析

---

## 4. 场景二：作为插件一键安装（支持插件的 Agent）

支持统一插件格式的宿主可以一次性同时安装 **MCP + Skill**，且生命周期联动：

### Antigravity

执行内置安装命令（默认安装到 `~/.gemini/config/plugins/arthas-agent-tool`）：

```bash
node dist/arthas-tool.mjs install
# 或在 npm link 后：
arthas-tool install
```

安装脚本会自动复制 `dist/arthas-tool.mjs`、`plugin.json`、`skills/`，并生成指向**本机绝对路径**的 `mcp_config.json`，确保从任何工作区启动都不会出现相对路径找不到文件的问题。

### Codex

仓库根目录已内置完整 Codex 插件清单，可直接按插件目录/本地 marketplace 加载：
- `.codex-plugin/plugin.json`
- `mcp.json`
- `.agents/plugins/marketplace.json`（`entry: "."`）

### Claude Code

仓库根目录已内置完整 Claude Code 插件清单，`.mcp.json` 使用官方 `${CLAUDE_PLUGIN_ROOT}` 占位符解析路径：
- `.claude-plugin/plugin.json`
- `.mcp.json`
- `.claude-plugin/marketplace.json`（`source: "."`）

---

## 5. 场景三：独立配置 MCP / Skill（通用 Agent 客户端）

对于不支持统一插件格式、而是**单独配置 MCP** 或 **分别配置 MCP 与 Skill** 的客户端（如 Cursor、Windsurf、Cline、Claude Desktop、Cherry Studio、OpenCode 等），请不要使用相对路径，按以下方式配置。

### 5.1 单独配置 MCP

根据你的使用环境任选一种写法：

#### 方案 A：单文件绝对路径（本地开发 / Windows GUI 客户端最稳妥，推荐）

直接指向打包好的单文件产物 `dist/arthas-tool.mjs`（无需 `node_modules`，可移动到任意目录）：

```json
{
  "mcpServers": {
    "arthas-agent-tool": {
      "command": "node",
      "args": ["C:/workspace/MyPlugin/arthas-agent-tool/dist/arthas-tool.mjs", "mcp"]
    }
  }
}
```

> macOS / Linux 请将路径替换为对应的绝对路径，例如 `"/Users/you/arthas-agent-tool/dist/arthas-tool.mjs"`。

#### 方案 B：使用全局命令名（最简洁，无路径依赖）

先执行 `npm link`（或发布到 npm 后执行 `npm i -g arthas-agent-tool`），再配置：

```json
{
  "mcpServers": {
    "arthas-agent-tool": {
      "command": "arthas-tool",
      "args": ["mcp"]
    }
  }
}
```

#### 方案 C：通过 `npx` 零安装启动（发布到 npm 后适用）

```json
{
  "mcpServers": {
    "arthas-agent-tool": {
      "command": "npx",
      "args": ["-y", "arthas-agent-tool", "mcp"]
    }
  }
}
```

### 5.2 同时独立配置 MCP + Skill

本项目中的 Skill（`skills/arthas-diagnostics/SKILL.md`）与 MCP 完全松耦合——Skill 内只引用 MCP 工具名（如 `jvm_health_snapshot`、`jvm_trace_slow`），不依赖任何相对路径。只需两步即可组合生效：

1. **配置 MCP**：按 [5.1 单独配置 MCP](#51-单独配置-mcp) 完成 MCP 注册。
2. **安装 Skill**：将仓库中的 `skills/arthas-diagnostics` 整个文件夹复制（或软链）到对应客户端的 Skill 扫描目录：
   - 通用全局目录：`~/.agents/skills/arthas-diagnostics/`
   - 项目级目录：`<your-project>/.agents/skills/arthas-diagnostics/`
   - 客户端专属目录：如 `.cursor/skills/arthas-diagnostics/`、`.claude/skills/arthas-diagnostics/` 等

> 如果你的客户端仅支持 MCP、不支持 Skill：MCP 工具本身已内置完整的 `description` 与 `inputSchema`，可独立正常使用；如需复用 5 套 SOP，可将 `skills/arthas-diagnostics/SKILL.md` 内容贴入客户端的自定义规则/提示词中。

---

## 6. 能力清单：MCP 工具与 Skill SOP

### 9 个高内聚 MCP 工具

| 分类 | 工具名 | 功能说明 |
| :--- | :--- | :--- |
| 连接发现 | `jvm_list_targets` | 通过 `jps` 列出本机 JVM 进程，并探测本地 `8563` API 是否已就绪 |
| 连接发现 | `jvm_connect` | 静默挂载本地 `pid`（必要时自动下载 Arthas 4.3.6）或直连已监听的 HTTP API |
| 全局诊断 | `jvm_health_snapshot` | 一键采集内存/GC（`memory`）+ 死锁/阻塞（`thread -b`）+ CPU Top N 线程 |
| 全局诊断 | `jvm_profile_cpu` | 使用 async-profiler 采样 N 秒（`cpu`/`alloc`/`lock`/`wall`），输出折叠栈 Top-N 热点聚合 |
| 类与方法 | `jvm_inspect_class` | 合并 `sc -d`（类元数据与加载源）、`sm`、按方法 `jad --source-only` 与 `classloader -l` |
| 类与方法 | `jvm_inspect_bean` | 受控只读 `vmtool getInstances`：无需流量直接查看 Spring Bean / 单例实例字段（禁 `--express`、限 `limit 1~3`、禁 `java.*` 基础类） |
| 类与方法 | `jvm_trace_slow` | 强制 `#cost` 耗时阈值、`-n` 次数上限与超时自动中断的慢调用追踪 |
| 类与方法 | `jvm_watch_method` | 观测入参/返回值/异常（传 `express: "target"` 也可看 Bean 实例），强制 `-n`、`-x` 与截断 |
| 兜底通道 | `jvm_exec_readonly` | 执行只读白名单内的其他 Arthas 命令（如 `jvm`、`mbean`、只读 `logger`、`sysprop`、`classloader -r`、`stack`、`monitor`、`getstatic`） |

### 5 套内置排查 SOP（`skills/arthas-diagnostics/SKILL.md`）

1. **CPU 飙高（High CPU）**：健康快照区分 GC/业务线程 → CPU 采样 Top-N 热点栈 → 反编译热点方法。
2. **慢接口 / 响应延迟（Slow API）**：确认类与方法 → `jvm_trace_slow` 逐层下钻 → `jvm_watch_method` 看入参/返回 → `wall` 采样排查 I/O 阻塞。
3. **线程死锁 / 锁竞争（Deadlock & Lock）**：`thread -b` 定位死锁/阻塞源 → `thread --state BLOCKED` → `lock` 采样 → 反编译临界区。
4. **代码未生效（Code Not Taking Effect）**：`sc -d` 查实际加载 JAR 源 + `jad` 核对运行期字节码 → `watch` 验证是否命中与代理类。
5. **类冲突（ClassNotFound / NoSuchMethodError）**：`sc -d` + `classloader -l` 查多类加载器 → `classloader -c <hash> -r` 定位冲突 JAR → `sm` 核对方法签名。

---

## 7. 安全与上下文护栏

所有命令默认在**只读安全模式**下运行：

- **高危命令硬拦截**：默认拦截 `ognl`、`redefine`、`retransform`、`heapdump`、`stop`、`mc`、`vmtool`，以及具有写副作用的参数变体（`vmoption <k> <v>`、`options <k> <v>`、`sysprop <k> <v>`、`logger -l/--level`、`tt -p`）和 Shell 拼接/重定向语法（`;`、`&&`、`||`、`>` 等）。CLI 仅在显式传入 `--allow-unsafe` 时放行。
- **防卡死与防 JVM 残留**：对 `watch` / `trace` / `stack` / `tt` / `dashboard` / `monitor` 强制注入/钳制 `-n`（默认 `3`，上限 `10`），对 `watch` 强制钳制 `-x`（默认 `2`，上限 `3`）；通过 Arthas async session 执行，默认 `15s` 超时后自动调用 `interrupt_job` 中断任务并 `close_session`。
- **防撑爆上下文**：自动剥离 ANSI 转义序列、结构化精简结果，并默认截断至 `8000` 字符（附带截断提示）。

---

## 8. Arthas 4.3.6 自动下载与内网离线配置

`arthas-boot.jar` 按以下优先级解析：

1. CLI 参数 `--boot-jar <path>`
2. 环境变量 `ARTHAS_BOOT_JAR`
3. 环境变量 `ARTHAS_HOME`（读取 `$ARTHAS_HOME/arthas-boot.jar`）
4. 本地缓存 `~/.arthas/arthas-boot.jar`
5. 首次自动下载：优先 `https://arthas.aliyun.com/arthas-boot.jar`，失败自动回退 Maven Central。

### 内网 / 离线环境配置

仓库不提交任何 `.jar` 文件。如目标机器无法访问外网，任选一种离线方案：

- **推荐（全离线）**：在外网下载 Arthas `4.3.6` 完整二进制包并解压，设置环境变量 `ARTHAS_HOME=/path/to/arthas`（同时提供 `arthas-boot.jar` 与 `arthas-core`/`arthas-agent`）。
- **单文件缓存**：将 `arthas-boot.jar` 放到 `~/.arthas/arthas-boot.jar`，或通过 `ARTHAS_BOOT_JAR=/path/to/arthas-boot.jar` 指定。

---

## 9. 常见问题与排错（FAQ）

- **`jps` 找不到或报错**：目标机器可能只装了 JRE 而非 JDK，请安装 JDK 并确保 `JAVA_HOME/bin` 在 `PATH` 中；可先执行 `arthas-tool doctor` 定位。
- **Windows 下某些 GUI 客户端配置 `"command": "arthas-tool"` 启动失败**：部分 GUI 应用不会解析 `.cmd` 垫片，请改用 [5.1 方案 A](#方案-a单文件绝对路径本地开发--windows-gui-客户端最稳妥推荐)（`"command": "node"` + `dist/arthas-tool.mjs` 绝对路径）。
- **8563 端口已被其他 JVM 占用**：通过 `--port <新端口>`（CLI）或 `jvm_connect` 的 `port` 参数指定其他空闲端口。
- **内网环境 attach 报下载超时**：参考 [第 8 节内网离线配置](#内网--离线环境配置) 配置 `ARTHAS_HOME`。

---

## 10. 发布流水线与项目结构

### GitHub Actions CI & Release 流水线

仓库已内置两套 GitHub Actions 工作流：

- **`.github/workflows/ci.yml`**：在 `push` / `pull_request` 时自动在 `ubuntu-latest` 与 `windows-latest`（Node 20 & 22）运行 `typecheck`、`build`、`test` 与 CLI 冒烟检查。
- **`.github/workflows/release.yml`**：推送 `v*` 标签（或手动触发 `workflow_dispatch`）时自动执行：
  1. 校验并打包 `dist/arthas-tool.mjs` 与多平台清单；
  2. 生成便携归档包 `arthas-agent-tool-<tag>.tar.gz`、`arthas-agent-tool-<tag>.zip` 以及独立文件 `arthas-tool-<tag>.mjs` 并创建 **GitHub Release**；
  3. 若在仓库 Secrets 中配置了 `NPM_TOKEN`，自动执行 `npm publish --access public` 发布到 npm。

发布新版本步骤：

```bash
# 1. 更新 package.json 版本号后构建验证
npm run typecheck && npm run build && npm test

# 2. 推送版本 tag 触发自动发布
git tag v0.1.0
git push origin v0.1.0
```

> 如 fork 到其他仓库，可通过环境变量 `ARTHAS_TOOL_REPO="<owner>/arthas-agent-tool"` 覆盖安装脚本默认拉取地址。

### 项目结构

```text
arthas-agent-tool/
├── .github/workflows/
│   ├── ci.yml                    # Ubuntu + Windows 自动校验流水线
│   └── release.yml               # 打 tag 自动发布 GitHub Releases（及可选 npm）
├── install.sh                    # macOS / Linux 免克隆一键安装脚本
├── install.ps1                   # Windows PowerShell 免克隆一键安装脚本
├── src/
│   ├── index.ts                  # 统一入口（CLI / mcp stdio 分发）
│   ├── core/                     # Connector、Arthas Boot/HTTP Client、护栏、进程发现、诊断编排
│   ├── cli/                      # 参数解析、CLI 子命令、Antigravity 插件安装器
│   └── mcp/                      # 手写 JSON-RPC 2.0 stdio 协议、MCP Server 与 9 个工具定义
├── skills/arthas-diagnostics/    # SKILL.md（5 套排查 SOP）
├── scripts/                      # esbuild 单文件构建、多平台清单同步、零依赖测试运行器
├── tests/                        # Node 原生 node:test 单元测试
└── dist/arthas-tool.mjs          # 单文件未压缩 ESM 构建产物
```

### 开发校验命令

```bash
npm run typecheck   # TypeScript 严格类型检查
npm run build       # 打包 dist/arthas-tool.mjs + 同步 8 份多平台清单
npm test            # 运行全部单元测试
```

> 架构上已在 `src/core/connector.ts` 预留 `Connector` 接口，Phase 2 可直接扩展 `ssh` / `k8s` 端口转发与 `tunnel` 连接器，无需改动上层 `ArthasHttpClient` 与 MCP 工具。
