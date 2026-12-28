import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ARTHAS_BOOT_DOWNLOAD_URLS,
  DEFAULT_ARTHAS_HOST,
  DEFAULT_ARTHAS_PORT,
  DEFAULT_ARTHAS_VERSION,
  DEFAULT_REPO_MIRROR,
} from './config.js';
import { ArthasHttpClient } from './arthas-client.js';

export interface BootJarResolution {
  jarPath: string;
  source: 'explicit' | 'env-boot-jar' | 'env-arthas-home' | 'cache' | 'downloaded';
  downloadUrl?: string;
}

export interface ResolveBootJarOptions {
  explicitPath?: string;
  autoDownload?: boolean;
  downloadUrls?: readonly string[];
  cacheDir?: string;
  fetchImpl?: typeof fetch;
}

export interface AttachOptions {
  pid: number;
  host?: string;
  port?: number;
  bootJar?: string;
  arthasVersion?: string;
  repoMirror?: string;
  timeoutMs?: number;
}

export interface AttachResult {
  pid: number;
  host: string;
  port: number;
  apiUrl: string;
  jarPath: string;
  jarSource: BootJarResolution['source'];
  alreadyAttached: boolean;
  stdout: string;
  stderr: string;
}

export function getDefaultArthasCacheDir(): string {
  return path.join(os.homedir(), '.arthas');
}

export function findJavaExecutable(): string {
  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'java.exe' : 'java';
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const candidate = path.join(javaHome, 'bin', exeName);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return exeName;
}

export function buildOfflineGuidance(cacheJarPath: string): string {
  return [
    `Unable to download arthas-boot.jar automatically.`,
    `Offline / Intranet setup options:`,
    `  1. Download arthas-boot.jar (Arthas ${DEFAULT_ARTHAS_VERSION}) on a networked machine and copy it to:`,
    `       ${cacheJarPath}`,
    `  2. Or set environment variable ARTHAS_BOOT_JAR=/path/to/arthas-boot.jar`,
    `  3. Or unpack the full Arthas ${DEFAULT_ARTHAS_VERSION} distribution and set ARTHAS_HOME=/path/to/arthas`,
    `     (so both arthas-boot.jar and arthas-core/agent jars are resolved completely offline).`,
  ].join('\n');
}

export async function resolveArthasBootJar(
  options: ResolveBootJarOptions = {},
): Promise<BootJarResolution> {
  const cacheDir = options.cacheDir ?? getDefaultArthasCacheDir();
  const cacheJarPath = path.join(cacheDir, 'arthas-boot.jar');

  if (options.explicitPath) {
    if (!existsSync(options.explicitPath)) {
      throw new Error(`Specified arthas-boot.jar does not exist: ${options.explicitPath}`);
    }
    return { jarPath: options.explicitPath, source: 'explicit' };
  }

  const envBootJar = process.env.ARTHAS_BOOT_JAR;
  if (envBootJar && existsSync(envBootJar)) {
    return { jarPath: envBootJar, source: 'env-boot-jar' };
  }

  const envArthasHome = process.env.ARTHAS_HOME;
  if (envArthasHome) {
    const homeBootJar = path.join(envArthasHome, 'arthas-boot.jar');
    if (existsSync(homeBootJar)) {
      return { jarPath: homeBootJar, source: 'env-arthas-home' };
    }
  }

  if (existsSync(cacheJarPath)) {
    const info = await stat(cacheJarPath);
    if (info.size > 0) {
      return { jarPath: cacheJarPath, source: 'cache' };
    }
  }

  if (options.autoDownload === false) {
    throw new Error(buildOfflineGuidance(cacheJarPath));
  }

  const urls = options.downloadUrls ?? ARTHAS_BOOT_DOWNLOAD_URLS;
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  const errors: string[] = [];

  await mkdir(cacheDir, { recursive: true });
  const tempPath = `${cacheJarPath}.${process.pid}.tmp`;

  for (const url of urls) {
    try {
      const response = await fetchFn(url, {
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        errors.push(`${url} -> HTTP ${response.status} ${response.statusText}`);
        continue;
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length < 1024) {
        errors.push(`${url} -> downloaded file too small (${bytes.length} bytes)`);
        continue;
      }
      await writeFile(tempPath, bytes);
      await rename(tempPath, cacheJarPath);
      return {
        jarPath: cacheJarPath,
        source: 'downloaded',
        downloadUrl: url,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      errors.push(`${url} -> ${message}`);
    }
  }

  throw new Error(
    `${buildOfflineGuidance(cacheJarPath)}\n\nDownload attempts failed:\n${errors.map((e) => `  - ${e}`).join('\n')}`,
  );
}

function runCommandWithTimeout(
  command: string,
  args: string[],
  timeoutMs: number,
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Command timed out after ${timeoutMs}ms: ${command} ${args.join(' ')}`));
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ exitCode: code, stdout, stderr });
      }
    });
  });
}

async function waitForHttpApi(apiUrl: string, timeoutMs: number): Promise<boolean> {
  const client = new ArthasHttpClient(apiUrl);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await client.ping(2_000)) {
      return true;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

export async function attachLocalJvm(options: AttachOptions): Promise<AttachResult> {
  const host = options.host ?? DEFAULT_ARTHAS_HOST;
  const port = options.port ?? DEFAULT_ARTHAS_PORT;
  const apiUrl = `http://${host}:${port}/api`;
  const arthasVersion = options.arthasVersion ?? DEFAULT_ARTHAS_VERSION;
  const repoMirror = options.repoMirror ?? DEFAULT_REPO_MIRROR;
  const timeoutMs = options.timeoutMs ?? 60_000;

  if (!Number.isInteger(options.pid) || options.pid <= 0) {
    throw new Error(`Invalid JVM PID: ${options.pid}`);
  }

  const resolved = await resolveArthasBootJar({
    explicitPath: options.bootJar,
    autoDownload: true,
  });

  const javaBin = findJavaExecutable();
  const args = [
    '-jar',
    resolved.jarPath,
    '--use-version',
    arthasVersion,
    '--repo-mirror',
    repoMirror,
    '--target-ip',
    host,
    '--http-port',
    String(port),
    '--telnet-port',
    '-1',
    '--attach-only',
    String(options.pid),
  ];

  const run = await runCommandWithTimeout(javaBin, args, timeoutMs);
  const combined = `${run.stdout}\n${run.stderr}`;
  const alreadyAttached = /already|port\s+\d+\s+is\s+used|arthas\s+server\s+already/i.test(combined);

  if (run.exitCode !== 0 && !alreadyAttached) {
    const offlineHint = /UnknownHostException|ConnectException|SocketTimeoutException|download/i.test(combined)
      ? `\n\n${buildOfflineGuidance(path.join(getDefaultArthasCacheDir(), 'arthas-boot.jar'))}`
      : '';
    throw new Error(
      `Failed to attach Arthas to PID ${options.pid} (exit code ${run.exitCode}).\n${combined.trim()}${offlineHint}`,
    );
  }

  const ready = await waitForHttpApi(apiUrl, 10_000);
  if (!ready) {
    throw new Error(
      `Arthas attach completed for PID ${options.pid}, but HTTP API did not respond at ${apiUrl} within 10s.\n${combined.trim()}`,
    );
  }

  return {
    pid: options.pid,
    host,
    port,
    apiUrl,
    jarPath: resolved.jarPath,
    jarSource: resolved.source,
    alreadyAttached,
    stdout: run.stdout.trim(),
    stderr: run.stderr.trim(),
  };
}
