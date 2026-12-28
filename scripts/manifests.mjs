import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

async function writeJson(relativePath, data) {
  const fullPath = path.join(ROOT_DIR, relativePath);
  await mkdir(path.dirname(fullPath), { recursive: true });
  await writeFile(fullPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  return relativePath;
}

export async function syncManifests() {
  const pkgRaw = await readFile(path.join(ROOT_DIR, 'package.json'), 'utf8');
  const pkg = JSON.parse(pkgRaw);

  const name = pkg.name;
  const version = pkg.version;
  const description =
    'Cross-platform Java runtime diagnostics for AI Agents powered by Arthas 4.3.6 (read-only guardrails by default).';

  const suggestedPrompts = [
    'List local Java processes and run a JVM health snapshot',
    'Trace slow calls on a Java service method exceeding 100ms',
    'Profile CPU hotspots for 10 seconds and summarize top stacks',
  ];

  const written = [];

  // 1. Antigravity: plugin.json + mcp_config.json
  written.push(
    await writeJson('plugin.json', {
      name,
      displayName: 'Arthas Java Diagnostics',
      version,
      description,
      logo: 'assets/logo.png',
      suggestedPrompts,
    }),
  );

  written.push(
    await writeJson('mcp_config.json', {
      mcpServers: {
        [name]: {
          command: 'node',
          args: ['dist/arthas-tool.mjs', 'mcp'],
        },
      },
    }),
  );

  // 2. Codex: .codex-plugin/plugin.json + mcp.json + .agents/plugins/marketplace.json (entry: ".")
  written.push(
    await writeJson('.codex-plugin/plugin.json', {
      name,
      version,
      description,
      skills: './skills',
      mcpServers: './mcp.json',
    }),
  );

  written.push(
    await writeJson('mcp.json', {
      mcpServers: {
        [name]: {
          command: 'node',
          args: ['dist/arthas-tool.mjs', 'mcp'],
        },
      },
    }),
  );

  written.push(
    await writeJson('.agents/plugins/marketplace.json', {
      name: `${name}-marketplace`,
      plugins: [
        {
          name,
          version,
          description,
          entry: '.',
        },
      ],
    }),
  );

  // 3. Claude Code: .claude-plugin/plugin.json + .mcp.json + .claude-plugin/marketplace.json (source: ".")
  written.push(
    await writeJson('.claude-plugin/plugin.json', {
      name,
      version,
      description,
      skills: './skills',
      mcpServers: './.mcp.json',
    }),
  );

  written.push(
    await writeJson('.mcp.json', {
      mcpServers: {
        [name]: {
          command: 'node',
          args: ['${CLAUDE_PLUGIN_ROOT}/dist/arthas-tool.mjs', 'mcp'],
        },
      },
    }),
  );

  written.push(
    await writeJson('.claude-plugin/marketplace.json', {
      name: `${name}-marketplace`,
      owner: {
        name,
      },
      plugins: [
        {
          name,
          version,
          description,
          source: '.',
        },
      ],
    }),
  );

  return written;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = await syncManifests();
  console.log(`Synced ${files.length} manifest files:\n${files.map((f) => `  - ${f}`).join('\n')}`);
}
