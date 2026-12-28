import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const TESTS_DIR = path.join(ROOT_DIR, 'tests');
const OUT_DIR = path.join(ROOT_DIR, '.test-dist');

async function main() {
  const entries = (await readdir(TESTS_DIR))
    .filter((f) => f.endsWith('.test.ts'))
    .map((f) => path.join(TESTS_DIR, f));

  if (entries.length === 0) {
    console.log('No test files found.');
    return;
  }

  await rm(OUT_DIR, { recursive: true, force: true });

  await build({
    entryPoints: entries,
    outdir: OUT_DIR,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node20',
    outExtension: { '.js': '.mjs' },
    minify: false,
    logLevel: 'silent',
  });

  const builtFiles = (await readdir(OUT_DIR))
    .filter((f) => f.endsWith('.test.mjs'))
    .map((f) => path.join(OUT_DIR, f));

  const res = spawnSync(process.execPath, ['--test', ...builtFiles], {
    stdio: 'inherit',
  });

  await rm(OUT_DIR, { recursive: true, force: true });
  process.exitCode = res.status ?? 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
