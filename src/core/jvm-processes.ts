import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  ARTHAS_BOOT_DOWNLOAD_URLS,
  DEFAULT_ARTHAS_HOST,
  DEFAULT_ARTHAS_PORT,
  DEFAULT_ARTHAS_VERSION,
} from './config.js';
import {
  findJavaExecutable,
  getDefaultArthasCacheDir,
  resolveArthasBootJar,
} from './arthas-boot.js';
import { ArthasHttpClient } from './arthas-client.js';

const execFileAsync = promisify(execFile);

export interface JvmProcessInfo {
  pid: number;
  mainClass: string;
  args: string;
}

export interface DoctorCheckItem {
  name: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

export interface DoctorReport {
  ok: boolean;
  platform: NodeJS.Platform;
  nodeVersion: string;
  arthasVersion: string;
  checks: DoctorCheckItem[];
}

export function findJpsExecutable(): string {
  const isWin = process.platform === 'win32';
  const exeName = isWin ? 'jps.exe' : 'jps';
  const javaHome = process.env.JAVA_HOME;
  if (javaHome) {
    const candidate = path.join(javaHome, 'bin', exeName);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return exeName;
}

export function parseJpsOutput(stdout: string): JvmProcessInfo[] {
  const processes: JvmProcessInfo[] = [];
  const lines = stdout.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const firstSpace = line.indexOf(' ');
    const pidStr = firstSpace >= 0 ? line.slice(0, firstSpace) : line;
    const rest = firstSpace >= 0 ? line.slice(firstSpace + 1).trim() : '';
    const pid = Number.parseInt(pidStr, 10);
    if (!Number.isInteger(pid) || pid <= 0) {
      continue;
    }

    const secondSpace = rest.indexOf(' ');
    const mainClass = secondSpace >= 0 ? rest.slice(0, secondSpace) : rest || '<unknown>';
    const args = secondSpace >= 0 ? rest.slice(secondSpace + 1).trim() : '';

    if (
      mainClass === 'Jps' ||
      mainClass === 'sun.tools.jps.Jps' ||
      mainClass === 'jdk.jcmd/sun.tools.jps.Jps'
    ) {
      continue;
    }

    processes.push({ pid, mainClass, args });
  }

  return processes;
}

export async function listLocalJvmProcesses(verbose = false): Promise<JvmProcessInfo[]> {
  const jpsBin = findJpsExecutable();
  const flags = verbose ? ['-lv'] : ['-l'];
  try {
    const { stdout } = await execFileAsync(jpsBin, flags, {
      timeout: 10_000,
      windowsHide: true,
    });
    return parseJpsOutput(stdout);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Failed to run "${jpsBin} ${flags.join(' ')}". Ensure a JDK (not just JRE) is installed and JAVA_HOME/PATH is configured.\nDetail: ${message}`,
    );
  }
}

export async function runDoctor(options: {
  host?: string;
  port?: number;
  checkNetwork?: boolean;
} = {}): Promise<DoctorReport> {
  const checks: DoctorCheckItem[] = [];
  const host = options.host ?? DEFAULT_ARTHAS_HOST;
  const port = options.port ?? DEFAULT_ARTHAS_PORT;

  // 1. Node.js version
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  checks.push({
    name: 'node',
    status: major >= 20 ? 'ok' : 'fail',
    detail: `Node.js v${process.versions.node} (requires >=20)`,
  });

  // 2. Java executable
  const javaBin = findJavaExecutable();
  try {
    const { stderr, stdout } = await execFileAsync(javaBin, ['-version'], {
      timeout: 5_000,
      windowsHide: true,
    });
    const firstLine = (stderr || stdout).split(/\r?\n/).find((l) => l.trim().length > 0) ?? 'detected';
    checks.push({
      name: 'java',
      status: 'ok',
      detail: `${javaBin} -> ${firstLine.trim()}`,
    });
  } catch (error) {
    checks.push({
      name: 'java',
      status: 'fail',
      detail: `Unable to execute "${javaBin}": ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  // 3. jps executable
  const jpsBin = findJpsExecutable();
  try {
    const procs = await listLocalJvmProcesses(false);
    checks.push({
      name: 'jps',
      status: 'ok',
      detail: `${jpsBin} available (${procs.length} local JVM process(es) visible)`,
    });
  } catch (error) {
    checks.push({
      name: 'jps',
      status: 'fail',
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  // 4. Arthas boot jar cache/env
  try {
    const resolved = await resolveArthasBootJar({ autoDownload: false });
    checks.push({
      name: 'arthas-boot-jar',
      status: 'ok',
      detail: `Found via ${resolved.source}: ${resolved.jarPath}`,
    });
  } catch {
    const cachePath = path.join(getDefaultArthasCacheDir(), 'arthas-boot.jar');
    checks.push({
      name: 'arthas-boot-jar',
      status: 'warn',
      detail: `Not cached yet (${cachePath}). Will auto-download Arthas ${DEFAULT_ARTHAS_VERSION} on first attach, or configure ARTHAS_BOOT_JAR / ARTHAS_HOME.`,
    });
  }

  // 5. Local Arthas HTTP endpoint
  const apiUrl = `http://${host}:${port}/api`;
  const client = new ArthasHttpClient(apiUrl);
  const apiUp = await client.ping(2_000);
  checks.push({
    name: 'arthas-http-api',
    status: apiUp ? 'ok' : 'warn',
    detail: apiUp
      ? `Reachable at ${apiUrl}`
      : `Not currently listening at ${apiUrl} (normal before attach)`,
  });

  // 6. Network reachability to download mirrors
  if (options.checkNetwork !== false) {
    const reachableMirrors: string[] = [];
    for (const url of ARTHAS_BOOT_DOWNLOAD_URLS) {
      try {
        const res = await fetch(url, {
          method: 'HEAD',
          signal: AbortSignal.timeout(3_000),
        });
        if (res.ok) {
          reachableMirrors.push(url);
        }
      } catch {
        // Ignore individual mirror failure
      }
    }
    checks.push({
      name: 'network-mirrors',
      status: reachableMirrors.length > 0 ? 'ok' : 'warn',
      detail:
        reachableMirrors.length > 0
          ? `Reachable: ${reachableMirrors.join(', ')}`
          : 'Unable to reach aliyun or Maven Central mirrors (offline mode requires ARTHAS_HOME / ARTHAS_BOOT_JAR)',
    });
  }

  const ok = checks.every((c) => c.status !== 'fail');
  return {
    ok,
    platform: process.platform,
    nodeVersion: process.versions.node,
    arthasVersion: DEFAULT_ARTHAS_VERSION,
    checks,
  };
}
