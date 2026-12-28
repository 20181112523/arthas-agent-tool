<p align="center">
  <img src="assets/logo.png" width="112" height="112" alt="arthas-agent-tool logo" />
</p>

<h1 align="center">arthas-agent-tool</h1>

<p align="center">
  面向 AI Agent 与开发者的跨平台 Java 运行时诊断工具兼插件（CLI + MCP + Skill）<br/>
  基于 <strong>Arthas 4.3.6 HTTP API</strong> · 零运行时依赖 · 默认只读护栏
</p>

---

## 环境要求

- Node.js `>= 20`
- JDK（含 `java` 与 `jps`，兼容 JDK 8 ~ JDK 25）

---

## 快速安装

### 1. 一键安装（免克隆，推荐）

自动扫描本机是否安装 **Antigravity / Codex / Claude Code**，交互式多选安装目标，支持同时安装全局 `arthas-tool` 命令：

**macOS / Linux**：
```bash
curl -fsSL https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.sh | bash
```

**Windows PowerShell**：
```powershell
irm https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.ps1 | iex
```

> 可选环境变量：`ARTHAS_TOOL_TARGETS="1,4"`（跳过交互）、`ARTHAS_TOOL_VERSION="v0.1.0"`、`ARTHAS_TOOL_HOME="<自定义目录>"`。

### 2. 从源码构建（本地开发）

```bash
npm install
npm run build
npm link          # 注册全局 arthas-tool 命令（卸载用: npm unlink -g arthas-agent-tool）
```

---

## 通用 Agent 客户端接入（Cursor / Windsurf / Cline / OpenCode 等）

### 仅配置 MCP

**方式 A：绝对路径（最稳妥，推荐 Windows GUI 客户端）**
```json
{
  "mcpServers": {
    "arthas-agent-tool": {
      "command": "node",
      "args": ["/path/to/arthas-agent-tool/dist/arthas-tool.mjs", "mcp"]
    }
  }
}
```

**方式 B：全局命令（需已通过一键脚本或 `npm link` 安装 `arthas-tool`）**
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

### 同时配置 MCP + Skill

1. 按上方完成 MCP 配置。
2. 将 `skills/arthas-diagnostics` 目录复制或软链到客户端的 Skill 目录（如 `~/.agents/skills/arthas-diagnostics/`、`.cursor/skills/arthas-diagnostics/` 或 `.claude/skills/arthas-diagnostics/`）。

---

## CLI 常用命令

| 命令 | 说明 |
| :--- | :--- |
| `arthas-tool doctor [--no-network] [--json]` | 检查 Node / Java / `jps` / Arthas 缓存 / 8563 端口 |
| `arthas-tool ps [-v] [--json]` | 列出本机 JVM 进程与 PID |
| `arthas-tool attach <pid> [--port 8563]` | 静默挂载 Arthas 4.3.6 到本地 HTTP API |
| `arthas-tool exec <cmd...> [--allow-unsafe]` | 非交互式执行 Arthas 命令（默认只读护栏生效） |
| `arthas-tool install` | 从本地构建产物安装到 Antigravity 插件目录 |
| `arthas-tool mcp` | 启动 stdio MCP Server |

---

## MCP 工具与排查 SOP

### 9 个内置 MCP 工具

| 工具名 | 功能 |
| :--- | :--- |
| `jvm_list_targets` | 列出本机 JVM 进程并探测本地 8563 HTTP API |
| `jvm_connect` | 静默挂载本地 PID（首次自动下载 Arthas 4.3.6）或直连已运行 API |
| `jvm_health_snapshot` | 一键采集内存/GC + 死锁/阻塞（`thread -b`）+ CPU Top N 线程 |
| `jvm_profile_cpu` | async-profiler 采样（`cpu`/`alloc`/`lock`/`wall`）并聚合 Top-N 热点栈 |
| `jvm_inspect_class` | 合并 `sc -d`、`sm`、按方法反编译 `jad` 与 `classloader -l` |
| `jvm_inspect_bean` | 受控只读 `vmtool getInstances`，无流量直接查看 Spring Bean 字段（禁 `--express` / 禁 `java.*` 基础类） |
| `jvm_trace_slow` | 强制 `#cost` 阈值、`-n` 上限与超时中断的慢调用追踪 |
| `jvm_watch_method` | 观测入参/返回值/异常（`express: "target"` 可看实例），强制 `-n` / `-x` / 截断 |
| `jvm_exec_readonly` | 只读白名单兜底命令（支持 `jvm`、`mbean`、只读 `logger`、`stack`、`monitor`、`getstatic` 等） |

### 5 套内置 Skill SOP（`skills/arthas-diagnostics/SKILL.md`）

1. **CPU 飙高**：区分 GC / 业务线程 → 采样热点栈 → 反编译定位代码
2. **慢接口**：`trace` 下钻 → `watch` 看入参返回 → `wall` 查 I/O 阻塞
3. **死锁 / 锁竞争**：`thread -b` → `BLOCKED` 分布 → `lock` 采样
4. **代码未生效**：`sc -d` 查 JAR 源 + `jad` 核对字节码 + `jvm_inspect_bean` / `watch` 验证
5. **类冲突**：`sc -d` + `classloader -l` / `-r` 定位冲突 JAR 与方法签名

---

## 安全护栏与离线配置

- **默认只读**：硬拦截 `ognl`、`redefine`、`retransform`、`heapdump`、`stop`、`mc`、`vmtool` 及写参数变体（`vmoption`/`options`/`sysprop` 赋值、`logger -l/--level`、`tt -p`）；流式命令强制限制 `-n`（默认 3，上限 10）、`-x`（默认 2，上限 3）、`15s` 超时自动 `interrupt_job` 与 `8000` 字符输出截断。
- **内网离线**：`arthas-boot.jar` 按 `--boot-jar` → `ARTHAS_BOOT_JAR` → `ARTHAS_HOME` → `~/.arthas/arthas-boot.jar` → 自动下载（aliyun 优先，Maven Central 回退）解析。内网环境解压 Arthas `4.3.6` 完整包并配置 `ARTHAS_HOME` 即可全离线运行。

---

## License

[MIT](LICENSE)
