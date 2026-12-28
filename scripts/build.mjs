import { build } from 'esbuild';
import { chmod } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncManifests } from './manifests.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_FILE = path.join(ROOT_DIR, 'dist', 'arthas-tool.mjs');

async function main() {
  await build({
    entryPoints: [path.join(ROOT_DIR, 'src', 'index.ts')],
    outfile: OUT_FILE,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    minify: false,
    sourcemap: false,
    legalComments: 'none',
    logLevel: 'info',
  });

  if (process.platform !== 'win32') {
    await chmod(OUT_FILE, 0o755);
  }

  const manifests = await syncManifests();
  console.log(`Built ${path.relative(ROOT_DIR, OUT_FILE)} (single-file unminified ESM)`);
  console.log(`Synced ${manifests.length} multi-platform manifest files.`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
