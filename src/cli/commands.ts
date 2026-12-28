import {
  CLI_NAME,
  DEFAULT_ARTHAS_HOST,
  DEFAULT_ARTHAS_PORT,
  DEFAULT_ARTHAS_VERSION,
  TOOL_NAME,
  TOOL_VERSION,
} from '../core/config.js';
import { DiagnosticService } from '../core/diagnostics.js';
import { GuardrailError } from '../core/guardrails.js';
import { listLocalJvmProcesses, runDoctor } from '../core/jvm-processes.js';
import {
  getBoolFlag,
  getNumberFlag,
  getStringFlag,
  parseCliArgs,
} from './args.js';
import { installAntigravityPlugin } from './install.js';

export function getHelpText(): string {
  return [
    `${CLI_NAME} (${TOOL_NAME} v${TOOL_VERSION}) - Cross-platform Java runtime diagnostic CLI & MCP server`,
    '',
    'Usage:',
    `  ${CLI_NAME} doctor [--no-network] [--json]`,
    `  ${CLI_NAME} ps [-v|--verbose] [--json]`,
    `  ${CLI_NAME} attach <pid> [--host 127.0.0.1] [--port 8563] [--boot-jar <path>] [--arthas-version ${DEFAULT_ARTHAS_VERSION}]`,
    `  ${CLI_NAME} exec <arthas-command...> [--host 127.0.0.1] [--port 8563] [--timeout 15000] [--max-chars 8000] [--allow-unsafe] [--json]`,
    `  ${CLI_NAME} mcp`,
    `  ${CLI_NAME} install [--target <dir>]`,
    '',
    'Safety:',
    '  Read-only by default. High-risk commands (ognl, redefine, retransform, heapdump, stop, mc, vmtool)',
    '  are blocked unless --allow-unsafe is explicitly passed.',
  ].join('\n');
}

export async function runCli(argv: string[]): Promise<number> {
  const parsed = parseCliArgs(argv);

  if (getBoolFlag(parsed.flags, 'version')) {
    console.log(`${TOOL_NAME} ${TOOL_VERSION}`);
    return 0;
  }

  if (!parsed.command || parsed.command === 'help' || getBoolFlag(parsed.flags, 'help')) {
    console.log(getHelpText());
    return 0;
  }

  const asJson = getBoolFlag(parsed.flags, 'json');
  const host = getStringFlag(parsed.flags, 'host') ?? DEFAULT_ARTHAS_HOST;
  const port = getNumberFlag(parsed.flags, 'port') ?? DEFAULT_ARTHAS_PORT;

  try {
    switch (parsed.command) {
      case 'doctor': {
        const checkNetwork = !getBoolFlag(parsed.flags, 'no-network');
        const report = await runDoctor({ host, port, checkNetwork });
        if (asJson) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(
            `Arthas Agent Tool Doctor (platform=${report.platform}, node=v${report.nodeVersion}, arthas=${report.arthasVersion})`,
          );
          for (const check of report.checks) {
            const badge =
              check.status === 'ok' ? '[OK]  ' : check.status === 'warn' ? '[WARN]' : '[FAIL]';
            console.log(`  ${badge} ${check.name}: ${check.detail}`);
          }
        }
        return report.ok ? 0 : 1;
      }

      case 'ps': {
        const verbose = getBoolFlag(parsed.flags, 'verbose');
        const processes = await listLocalJvmProcesses(verbose);
        if (asJson) {
          console.log(JSON.stringify(processes, null, 2));
        } else if (processes.length === 0) {
          console.log('No local JVM processes found.');
        } else {
          console.log('PID\tMAIN_CLASS');
          for (const p of processes) {
            console.log(verbose && p.args ? `${p.pid}\t${p.mainClass} ${p.args}` : `${p.pid}\t${p.mainClass}`);
          }
        }
        return 0;
      }

      case 'attach': {
        const pidStr = parsed.positionals[0] ?? getStringFlag(parsed.flags, 'pid');
        if (!pidStr) {
          console.error(`Usage: ${CLI_NAME} attach <pid> [--host 127.0.0.1] [--port 8563]`);
          return 2;
        }
        const pid = Number.parseInt(pidStr, 10);
        if (!Number.isInteger(pid) || pid <= 0) {
          console.error(`Invalid PID: ${pidStr}`);
          return 2;
        }

        const service = new DiagnosticService({
          defaultApiUrl: `http://${host}:${port}/api`,
        });
        const endpoint = await service.connect({
          pid,
          host,
          port,
          bootJar: getStringFlag(parsed.flags, 'boot-jar'),
          arthasVersion: getStringFlag(parsed.flags, 'arthas-version'),
          repoMirror: getStringFlag(parsed.flags, 'repo-mirror'),
        });

        if (asJson) {
          console.log(JSON.stringify({ endpoint, status: service.getConnector().describe() }, null, 2));
        } else {
          console.log(`Attached to JVM PID ${pid}. Arthas HTTP API ready at ${endpoint.apiUrl}`);
        }
        return 0;
      }

      case 'exec': {
        const rawCommand = parsed.positionals.join(' ').trim();
        if (!rawCommand) {
          console.error(`Usage: ${CLI_NAME} exec <arthas-command...>`);
          return 2;
        }

        const service = new DiagnosticService({
          defaultApiUrl: `http://${host}:${port}/api`,
        });

        const pid = getNumberFlag(parsed.flags, 'pid');
        if (pid !== undefined) {
          await service.connect({ pid, host, port });
        }

        const allowUnsafe = getBoolFlag(parsed.flags, 'allow-unsafe');
        const timeoutMs = getNumberFlag(parsed.flags, 'timeout');
        const maxOutputChars = getNumberFlag(parsed.flags, 'max-chars');

        const summary = await service.execGuarded(rawCommand, {
          allowUnsafe,
          readonlyOnly: !allowUnsafe,
          timeoutMs,
          maxOutputChars,
        });

        if (asJson) {
          console.log(JSON.stringify(summary, null, 2));
        } else {
          for (const w of summary.warnings) {
            console.error(`[guardrail] ${w}`);
          }
          console.log(summary.output);
        }
        return summary.state === 'FAILED' ? 1 : 0;
      }

      case 'install': {
        const targetDir = getStringFlag(parsed.flags, 'target');
        const result = await installAntigravityPlugin({ targetDir });
        if (asJson) {
          console.log(JSON.stringify(result, null, 2));
        } else {
          console.log(`Installed ${TOOL_NAME} plugin to: ${result.targetDir}`);
          console.log(`MCP command: ${result.mcpServerCommand} ${result.mcpServerArgs.join(' ')}`);
        }
        return 0;
      }

      default: {
        console.error(`Unknown command: "${parsed.command}". Run "${CLI_NAME} --help" for usage.`);
        return 2;
      }
    }
  } catch (error) {
    if (error instanceof GuardrailError) {
      console.error(`[BLOCKED:${error.code}] ${error.message}`);
      return 3;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
