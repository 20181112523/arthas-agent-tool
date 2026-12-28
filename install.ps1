# One-click installer for arthas-agent-tool (Windows PowerShell)
# Usage:
#   irm https://raw.githubusercontent.com/20181112523/arthas-agent-tool/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'

$Repo = if ($env:ARTHAS_TOOL_REPO) { $env:ARTHAS_TOOL_REPO } else { '20181112523/arthas-agent-tool' }
$Version = if ($env:ARTHAS_TOOL_VERSION) { $env:ARTHAS_TOOL_VERSION } else { 'latest' }
$InstallDir = if ($env:ARTHAS_TOOL_DIR) { $env:ARTHAS_TOOL_DIR } else { Join-Path $HOME '.gemini\config\plugins\arthas-agent-tool' }
$ExtraSkillDir = $env:ARTHAS_TOOL_SKILL_DIR

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  throw 'Node.js (>=20) is required but was not found in PATH.'
}

$nodeMajor = [int](& node -p "process.versions.node.split('.')[0]")
if ($nodeMajor -lt 20) {
  $nodeVer = & node -v
  throw "Node.js >= 20 is required (found $nodeVer)."
}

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
  Write-Host "Downloading $DownloadUrl ..."
  Invoke-WebRequest -Uri $DownloadUrl -OutFile $ZipPath

  New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
  Expand-Archive -Path $ZipPath -DestinationPath $InstallDir -Force

  $EntryPath = (Join-Path $InstallDir 'dist\arthas-tool.mjs') -replace '\\', '/'
  $McpConfigPath = Join-Path $InstallDir 'mcp_config.json'
  $McpConfigJson = @{
    mcpServers = @{
      'arthas-agent-tool' = @{
        command = 'node'
        args    = @($EntryPath, 'mcp')
      }
    }
  } | ConvertTo-Json -Depth 5

  Set-Content -Path $McpConfigPath -Value $McpConfigJson -Encoding UTF8

  if ($ExtraSkillDir) {
    New-Item -ItemType Directory -Path $ExtraSkillDir -Force | Out-Null
    Copy-Item -Path (Join-Path $InstallDir 'skills\arthas-diagnostics\*') -Destination $ExtraSkillDir -Recurse -Force
    Write-Host "Copied skill to: $ExtraSkillDir"
  }

  Write-Host ""
  Write-Host "Installed arthas-agent-tool $Version to: $InstallDir"
  Write-Host "Verify CLI:"
  Write-Host "  node `"$EntryPath`" doctor"
  Write-Host ""
  Write-Host "Generic MCP config snippet (for Cursor / Windsurf / Cline / etc.):"
  Write-Host $McpConfigJson
}
finally {
  Remove-Item -Path $TempDir -Recurse -Force -ErrorAction SilentlyContinue
}
