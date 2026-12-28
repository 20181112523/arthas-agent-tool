import { existsSync } from 'node:fs';
import { copyFile, cp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOL_NAME } from '../core/config.js';

export interface InstallResult {
  targetDir: string;
  installedFiles: string[];
  mcpServerCommand: string;
  mcpServerArgs: string[];
}

export function resolvePackageRoot(): string {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);
  // When bundled into dist/arthas-tool.mjs, package root is parent of dist/
  if (path.basename(currentDir) === 'dist') {
    return path.resolve(currentDir, '..');
  }
  // When running from src/cli/install.ts
  return path.resolve(currentDir, '..', '..');
}

export function getDefaultAntigravityPluginDir(): string {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', TOOL_NAME);
}

export async function installAntigravityPlugin(options: {
  targetDir?: string;
} = {}): Promise<InstallResult> {
  const packageRoot = resolvePackageRoot();
  const targetDir = options.targetDir ?? getDefaultAntigravityPluginDir();

  const distEntry = path.join(packageRoot, 'dist', 'arthas-tool.mjs');
  const pluginJson = path.join(packageRoot, 'plugin.json');
  const skillsDir = path.join(packageRoot, 'skills');
  const assetsDir = path.join(packageRoot, 'assets');

  if (!existsSync(distEntry)) {
    throw new Error(
      `Built artifact not found at ${distEntry}. Run "npm run build" before installing.`,
    );
  }
  if (!existsSync(pluginJson)) {
    throw new Error(
      `Antigravity plugin.json not found at ${pluginJson}. Run "npm run build" first.`,
    );
  }

  const targetDistDir = path.join(targetDir, 'dist');
  const targetEntry = path.join(targetDistDir, 'arthas-tool.mjs');
  const targetPluginJson = path.join(targetDir, 'plugin.json');
  const targetMcpConfig = path.join(targetDir, 'mcp_config.json');
  const targetSkillsDir = path.join(targetDir, 'skills');
  const targetAssetsDir = path.join(targetDir, 'assets');

  await mkdir(targetDistDir, { recursive: true });
  await copyFile(distEntry, targetEntry);
  await copyFile(pluginJson, targetPluginJson);

  if (existsSync(skillsDir)) {
    await cp(skillsDir, targetSkillsDir, { recursive: true, force: true });
  }
  if (existsSync(assetsDir)) {
    await cp(assetsDir, targetAssetsDir, { recursive: true, force: true });
  }

  const mcpConfig = {
    mcpServers: {
      'arthas-agent-tool': {
        command: 'node',
        args: [targetEntry, 'mcp'],
      },
    },
  };
  await writeFile(targetMcpConfig, `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8');

  return {
    targetDir,
    installedFiles: [targetEntry, targetPluginJson, targetMcpConfig, targetSkillsDir],
    mcpServerCommand: 'node',
    mcpServerArgs: [targetEntry, 'mcp'],
  };
}
