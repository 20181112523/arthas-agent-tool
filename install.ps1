# Interactive one-click installer for arthas-agent-tool (Windows PowerShell)
# Usage:
#   irm https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'

$Repo = if ($env:ARTHAS_TOOL_REPO) { $env:ARTHAS_TOOL_REPO } else { '20181112523/arthas-agent-tool' }
$Version = if ($env:ARTHAS_TOOL_VERSION) { $env:ARTHAS_TOOL_VERSION } else { 'latest' }
$CoreDir = if ($env:ARTHAS_TOOL_HOME) { $env:ARTHAS_TOOL_HOME } else { Join-Path $HOME '.arthas-agent-tool' }
$ReadmeUrl = "https://github.com/$Repo#readme"

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw 'Node.js (>=20) is required but was not found in PATH.'
}

$nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 20) {
  $nodeVer = & node -v
  throw "Node.js >= 20 is required (found $nodeVer)."
}

# --- 1. Scan installed Agents ---
$HasAntigravity = (Test-Path (Join-Path $HOME '.gemini\config')) -or (Test-Path (Join-Path $HOME '.gemini'))
$HasCodex = (Test-Path (Join-Path $HOME '.codex')) -or [bool](Get-Command codex -ErrorAction SilentlyContinue)
$HasClaude = (Test-Path (Join-Path $HOME '.claude')) -or [bool](Get-Command claude -ErrorAction SilentlyContinue)

function Format-Status([bool]$Detected) {
  if ($Detected) { return '[已检测到]' } else { return '[未检测到]' }
}

Write-Host ""
Write-Host "=== arthas-agent-tool 安装向导 ==="
Write-Host "本机 Agent 检测结果："
Write-Host ("  1) Antigravity   " + (Format-Status $HasAntigravity))
Write-Host ("  2) Codex         " + (Format-Status $HasCodex))
Write-Host ("  3) Claude Code   " + (Format-Status $HasClaude))
Write-Host "  4) 全局 CLI 命令 (安装 arthas-tool 到 %USERPROFILE%\.local\bin)"
Write-Host ""

if (-not $HasAntigravity -and -not $HasCodex -and -not $HasClaude) {
  Write-Host "[提示] 本机未检测到 Antigravity / Codex / Claude Code。" -ForegroundColor Yellow
  Write-Host "       如果你使用其他通用 Agent（Cursor / Windsurf / Cline / OpenCode 等），"
  Write-Host "       请参考 README 中的「通用 Agent 客户端」配置方式："
  Write-Host "       $ReadmeUrl"
  Write-Host ""
}

# --- 2. Interactive selection (or env override ARTHAS_TOOL_TARGETS) ---
$Selected = $env:ARTHAS_TOOL_TARGETS
if (-not $Selected) {
  $Defaults = @()
  if ($HasAntigravity) { $Defaults += '1' }
  if ($HasCodex) { $Defaults += '2' }
  if ($HasClaude) { $Defaults += '3' }
  $Defaults += '4'
  $DefaultStr = $Defaults -join ','

  $UserInput = Read-Host "请输入要安装的编号（多选用逗号分隔，例如 1,4；输入 all 安装全部；直接回车使用默认: $DefaultStr）"
  $Selected = if ([string]::IsNullOrWhiteSpace($UserInput)) { $DefaultStr } else { $UserInput }
}

$InstallAntigravity = $false
$InstallCodex = $false
$InstallClaude = $false
$InstallCli = $false

$Normalized = $Selected.ToLowerInvariant().Replace(' ', '')
if ($Normalized -eq 'all') {
  $InstallAntigravity = $true
  $InstallCodex = $true
  $InstallClaude = $true
  $InstallCli = $true
} else {
  foreach ($part in ($Normalized -split ',')) {
    switch ($part) {
      '1'           { $InstallAntigravity = $true }
      'antigravity' { $InstallAntigravity = $true }
      '2'           { $InstallCodex = $true }
      'codex'       { $InstallCodex = $true }
      '3'           { $InstallClaude = $true }
      'claude'      { $InstallClaude = $true }
      'claudecode'  { $InstallClaude = $true }
      '4'           { $InstallCli = $true }
      'cli'         { $InstallCli = $true }
      ''            { }
      default       { Write-Host "[警告] 忽略未知选项: $part" -ForegroundColor Yellow }
    }
  }
}

if (-not $InstallAntigravity -and -not $InstallCodex -and -not $InstallClaude -and -not $InstallCli) {
  Write-Host "未选择任何安装项，已退出。"
  Write-Host "通用 Agent 配置方式请参考 README：$ReadmeUrl"
  return
}

if ($InstallAntigravity -and -not $HasAntigravity) {
  Write-Host "[提示] 未检测到 Antigravity，仍将为你写入其插件目录（通用 Agent 配置方式请看 README：$ReadmeUrl）。" -ForegroundColor Yellow
}
if ($InstallCodex -and -not $HasCodex) {
  Write-Host "[提示] 未检测到 Codex，仍将为你安装 Skill 并输出 Codex 配置指引（通用 Agent 配置方式请看 README：$ReadmeUrl）。" -ForegroundColor Yellow
}
if ($InstallClaude -and -not $HasClaude) {
  Write-Host "[提示] 未检测到 Claude Code，仍将为你安装 Skill 并输出 Claude Code 配置指引（通用 Agent 配置方式请看 README：$ReadmeUrl）。" -ForegroundColor Yellow
}

# --- 3. Download release archive ---
if ($Version -eq 'latest') {
  $releaseInfo = Invoke-RestMethod -Uri "https://api.github.com/repos/$Repo/releases/latest" -Headers @{ 'User-Agent' = 'arthas-agent-tool-installer' }
  $Version = $releaseInfo.tag_name
}

$AssetName = "arthas-agent-tool-$Version.zip"
$DownloadUrl = "https://github.com/$Repo/releases/download/$Version/$AssetName"

$TempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("arthas-agent-tool-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $TempDir -Force | Out-Null

try {
  $ZipPath = Join-Path $TempDir $AssetName
  Write-Host ""
  Write-Host "正在下载 $DownloadUrl ..."
  Invoke-WebRequest -Uri $DownloadUrl -OutFile $ZipPath

  New-Item -ItemType Directory -Path $CoreDir -Force | Out-Null
  Expand-Archive -Path $ZipPath -DestinationPath $CoreDir -Force
  $CoreEntry = (Join-Path $CoreDir 'dist\arthas-tool.mjs') -replace '\\', '/'

  # --- 4. Apply selected targets ---
  if ($InstallAntigravity) {
    $AgyDir = Join-Path $HOME '.gemini\config\plugins\arthas-agent-tool'
    New-Item -ItemType Directory -Path $AgyDir -Force | Out-Null
    Expand-Archive -Path $ZipPath -DestinationPath $AgyDir -Force

    $AgyEntry = (Join-Path $AgyDir 'dist\arthas-tool.mjs') -replace '\\', '/'
    $McpConfigJson = @{
      mcpServers = @{
        'arthas-agent-tool' = @{
          command = 'node'
          args    = @($AgyEntry, 'mcp')
        }
      }
    } | ConvertTo-Json -Depth 5
    Set-Content -Path (Join-Path $AgyDir 'mcp_config.json') -Value $McpConfigJson -Encoding UTF8
    Write-Host "[完成] Antigravity 插件已安装到: $AgyDir" -ForegroundColor Green
  }

  if ($InstallCodex) {
    $CodexSkillDir = Join-Path $HOME '.agents\skills\arthas-diagnostics'
    New-Item -ItemType Directory -Path $CodexSkillDir -Force | Out-Null
    Copy-Item -Path (Join-Path $CoreDir 'skills\arthas-diagnostics\*') -Destination $CodexSkillDir -Recurse -Force
    Write-Host "[完成] Codex Skill 已安装到: $CodexSkillDir" -ForegroundColor Green
    Write-Host "       Codex MCP 配置：command = `"node`", args = [`"$CoreEntry`", `"mcp`"]"
  }

  if ($InstallClaude) {
    $ClaudeSkillDir = Join-Path $HOME '.claude\skills\arthas-diagnostics'
    New-Item -ItemType Directory -Path $ClaudeSkillDir -Force | Out-Null
    Copy-Item -Path (Join-Path $CoreDir 'skills\arthas-diagnostics\*') -Destination $ClaudeSkillDir -Recurse -Force
    Write-Host "[完成] Claude Code Skill 已安装到: $ClaudeSkillDir" -ForegroundColor Green
    if (Get-Command claude -ErrorAction SilentlyContinue) {
      Write-Host "       可执行以下命令注册 MCP："
      Write-Host "       claude mcp add arthas-agent-tool -- node `"$CoreEntry`" mcp"
    } else {
      Write-Host "       Claude Code MCP 配置：command = `"node`", args = [`"$CoreEntry`", `"mcp`"]"
    }
  }

  if ($InstallCli) {
    $BinDir = Join-Path $HOME '.local\bin'
    New-Item -ItemType Directory -Path $BinDir -Force | Out-Null
    $CmdPath = Join-Path $BinDir 'arthas-tool.cmd'
    $CmdContent = "@echo off`r`nnode `"$CoreEntry`" %*`r`n"
    Set-Content -Path $CmdPath -Value $CmdContent -Encoding ASCII

    $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    if (-not $UserPath) { $UserPath = '' }
    $PathItems = $UserPath -split ';' | Where-Object { $_ }
    if ($PathItems -notcontains $BinDir) {
      $NewPath = ($PathItems + $BinDir) -join ';'
      [Environment]::SetEnvironmentVariable('Path', $NewPath, 'User')
      Write-Host "[完成] 全局 CLI 已安装到: $CmdPath（已自动添加到用户 PATH，重开终端后可直接运行 arthas-tool）" -ForegroundColor Green
    } else {
      Write-Host "[完成] 全局 CLI 已安装到: $CmdPath" -ForegroundColor Green
    }
  }

  Write-Host ""
  Write-Host "=== 安装完成（$Version） ==="
  Write-Host "核心产物路径: $CoreEntry"
  Write-Host "环境自检命令: node `"$CoreEntry`" doctor"
  Write-Host "其他通用 Agent 配置方式请参考 README: $ReadmeUrl"
}
finally {
  Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
