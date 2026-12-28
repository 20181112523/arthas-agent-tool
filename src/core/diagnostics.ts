import { existsSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_ARTHAS_HOST,
  DEFAULT_ARTHAS_PORT,
  DEFAULT_EXPAND_DEPTH,
  DEFAULT_LIMIT_COUNT,
  DEFAULT_MAX_OUTPUT_CHARS,
  DEFAULT_TIMEOUT_MS,
  MAX_EXPAND_DEPTH,
  MAX_LIMIT_COUNT,
} from './config.js';
import { ArthasHttpClient, type ExecCommandResult } from './arthas-client.js';
import {
  LocalConnector,
  type ConnectOptions,
  type Connector,
  type ConnectorEndpoint,
} from './connector.js';
import {
  applyGuardrails,
  formatArthasResults,
  GuardrailError,
  truncateOutput,
  type GuardrailOptions,
} from './guardrails.js';
import { listLocalJvmProcesses, type JvmProcessInfo } from './jvm-processes.js';

export interface CommandExecutionSummary {
  command: string;
  originalCommand: string;
  state: string;
  timedOut: boolean;
  interrupted: boolean;
  truncated: boolean;
  originalLength: number;
  durationMs: number;
  warnings: string[];
  output: string;
}

export interface CollapsedStackEntry {
  stack: string;
  samples: number;
  percentage: number;
}

export interface CollapsedProfileSummary {
  totalSamples: number;
  uniqueStacks: number;
  topStacks: CollapsedStackEntry[];
  formatted: string;
}

export function aggregateCollapsedStacks(
  collapsedText: string,
  topN = 20,
): CollapsedProfileSummary {
  const counts = new Map<string, number>();
  let totalSamples = 0;

  for (const rawLine of collapsedText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const lastSpace = line.lastIndexOf(' ');
    if (lastSpace <= 0) {
      continue;
    }
    const stack = line.slice(0, lastSpace).trim();
    const samples = Number.parseInt(line.slice(lastSpace + 1).trim(), 10);
    if (!stack || !Number.isFinite(samples) || samples <= 0) {
      continue;
    }
    counts.set(stack, (counts.get(stack) ?? 0) + samples);
    totalSamples += samples;
  }

  const sorted = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(1, Math.min(topN, 50)));

  const topStacks: CollapsedStackEntry[] = sorted.map(([stack, samples]) => ({
    stack,
    samples,
    percentage: totalSamples > 0 ? Number(((samples / totalSamples) * 100).toFixed(2)) : 0,
  }));

  const lines: string[] = [
    `Total samples: ${totalSamples}, unique stacks: ${counts.size}, showing top ${topStacks.length}:`,
  ];

  topStacks.forEach((entry, idx) => {
    lines.push(`${idx + 1}. [${entry.percentage}% | ${entry.samples} samples] ${entry.stack}`);
  });

  return {
    totalSamples,
    uniqueStacks: counts.size,
    topStacks,
    formatted: lines.join('\n'),
  };
}

export interface DiagnosticServiceOptions {
  connector?: Connector;
  clientFactory?: (apiUrl: string) => ArthasHttpClient;
  defaultApiUrl?: string;
}

export class DiagnosticService {
  private readonly connector: Connector;
  private readonly clientFactory: (apiUrl: string) => ArthasHttpClient;
  private readonly defaultApiUrl: string;
  private client?: ArthasHttpClient;

  public constructor(options: DiagnosticServiceOptions = {}) {
    this.connector = options.connector ?? new LocalConnector();
    this.clientFactory = options.clientFactory ?? ((url) => new ArthasHttpClient(url));
    this.defaultApiUrl =
      options.defaultApiUrl ?? `http://${DEFAULT_ARTHAS_HOST}:${DEFAULT_ARTHAS_PORT}/api`;
  }

  public getConnector(): Connector {
    return this.connector;
  }

  public async listTargets(verbose = false): Promise<{
    processes: JvmProcessInfo[];
    activeEndpoint?: ConnectorEndpoint;
    defaultApiReachable: boolean;
  }> {
    const processes = await listLocalJvmProcesses(verbose);
    const probeClient = this.clientFactory(this.defaultApiUrl);
    const defaultApiReachable = await probeClient.ping(1_500);
    return {
      processes,
      activeEndpoint: this.connector.getEndpoint(),
      defaultApiReachable,
    };
  }

  public async connect(options: ConnectOptions = {}): Promise<ConnectorEndpoint> {
    const endpoint = await this.connector.connect(options);
    this.client = this.clientFactory(endpoint.apiUrl);
    return endpoint;
  }

  private getClient(): ArthasHttpClient {
    if (this.client) {
      return this.client;
    }
    const endpoint = this.connector.getEndpoint();
    const apiUrl = endpoint?.apiUrl ?? this.defaultApiUrl;
    this.client = this.clientFactory(apiUrl);
    return this.client;
  }

  public async execGuarded(
    rawCommand: string,
    options: GuardrailOptions = {},
  ): Promise<CommandExecutionSummary> {
    const guarded = applyGuardrails(rawCommand, options);
    const client = this.getClient();
    const res: ExecCommandResult = await client.exec(guarded.command, {
      timeoutMs: guarded.timeoutMs,
      useAsyncSession: guarded.useAsyncSession,
    });

    const formatted = formatArthasResults(res.results);
    const truncated = truncateOutput(formatted, guarded.maxOutputChars);
    const warnings = [...guarded.warnings];
    if (res.timedOut) {
      warnings.push(
        res.interrupted
          ? `Command timed out after ${guarded.timeoutMs}ms and was automatically interrupted to prevent lingering jobs.`
          : `Command timed out after ${guarded.timeoutMs}ms.`,
      );
    }

    return {
      command: guarded.command,
      originalCommand: guarded.originalCommand,
      state: res.state,
      timedOut: res.timedOut,
      interrupted: res.interrupted,
      truncated: truncated.truncated,
      originalLength: truncated.originalLength,
      durationMs: res.durationMs,
      warnings,
      output: truncated.text,
    };
  }

  public async healthSnapshot(options: {
    topThreads?: number;
    sampleIntervalMs?: number;
    maxOutputChars?: number;
  } = {}): Promise<{
    sections: { memory: string; deadlocks: string; topThreads: string };
    output: string;
    truncated: boolean;
  }> {
    const topThreads = Math.max(1, Math.min(options.topThreads ?? 5, 20));
    const intervalMs = Math.max(200, Math.min(options.sampleIntervalMs ?? 1_000, 5_000));
    const maxChars = options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS;

    const [memoryRes, deadlockRes, topRes] = await Promise.all([
      this.execGuarded('memory', { timeoutMs: 8_000, maxOutputChars: 3_000 }),
      this.execGuarded('thread -b', { timeoutMs: 8_000, maxOutputChars: 3_000 }),
      this.execGuarded(`thread -n ${topThreads} -i ${intervalMs}`, {
        timeoutMs: intervalMs + 8_000,
        maxOutputChars: 4_000,
      }),
    ]);

    const combined = [
      '=== MEMORY & GC ===',
      memoryRes.output,
      '',
      '=== BLOCKING / DEADLOCKED THREADS (thread -b) ===',
      deadlockRes.output,
      '',
      `=== TOP ${topThreads} CPU THREADS (interval ${intervalMs}ms) ===`,
      topRes.output,
    ].join('\n');

    const truncated = truncateOutput(combined, maxChars);
    return {
      sections: {
        memory: memoryRes.output,
        deadlocks: deadlockRes.output,
        topThreads: topRes.output,
      },
      output: truncated.text,
      truncated: truncated.truncated,
    };
  }

  public async inspectClass(options: {
    classPattern: string;
    methodName?: string;
    includeSource?: boolean;
    includeClassLoader?: boolean;
    classLoaderHash?: string;
    maxOutputChars?: number;
  }): Promise<{ output: string; truncated: boolean }> {
    const cls = options.classPattern.trim();
    if (!cls) {
      throw new Error('classPattern is required.');
    }

    const hashFlag = options.classLoaderHash ? `-c ${options.classLoaderHash}` : '';
    const sections: string[] = [];

    const scCmd = ['sc', '-d', hashFlag, cls].filter(Boolean).join(' ');
    const scRes = await this.execGuarded(scCmd, { timeoutMs: 10_000, maxOutputChars: 3_000 });
    sections.push(`=== CLASS METADATA (${scCmd}) ===\n${scRes.output}`);

    const smCmd = ['sm', hashFlag, cls, options.methodName ?? ''].filter(Boolean).join(' ');
    const smRes = await this.execGuarded(smCmd, { timeoutMs: 10_000, maxOutputChars: 2_500 });
    sections.push(`=== METHODS (${smCmd}) ===\n${smRes.output}`);

    const shouldJad = options.includeSource ?? Boolean(options.methodName);
    if (shouldJad) {
      const jadCmd = ['jad', '--source-only', hashFlag, cls, options.methodName ?? '']
        .filter(Boolean)
        .join(' ');
      const jadRes = await this.execGuarded(jadCmd, { timeoutMs: 15_000, maxOutputChars: 4_500 });
      sections.push(`=== DECOMPILED SOURCE (${jadCmd}) ===\n${jadRes.output}`);
    }

    if (options.includeClassLoader) {
      const clRes = await this.execGuarded('classloader -l', {
        timeoutMs: 10_000,
        maxOutputChars: 2_500,
      });
      sections.push(`=== CLASSLOADERS (classloader -l) ===\n${clRes.output}`);
    }

    const truncated = truncateOutput(
      sections.join('\n\n'),
      options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS,
    );
    return {
      output: truncated.text,
      truncated: truncated.truncated,
    };
  }

  public async traceSlow(options: {
    classPattern: string;
    methodPattern: string;
    minCostMs?: number;
    limit?: number;
    timeoutMs?: number;
    skipJdkMethod?: boolean;
    maxOutputChars?: number;
  }): Promise<CommandExecutionSummary> {
    const minCostMs = Math.max(1, options.minCostMs ?? 100);
    const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIMIT_COUNT, MAX_LIMIT_COUNT));
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const skipJdk = options.skipJdkMethod !== false;

    const parts = [
      'trace',
      '-n',
      String(limit),
      ...(skipJdk ? ['--skipJDKMethod', 'true'] : ['--skipJDKMethod', 'false']),
      options.classPattern.trim(),
      options.methodPattern.trim(),
      `'#cost>${minCostMs}'`,
    ];

    return this.execGuarded(parts.join(' '), {
      timeoutMs,
      maxOutputChars: options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS,
    });
  }

  public async watchMethod(options: {
    classPattern: string;
    methodPattern: string;
    express?: string;
    condition?: string;
    when?: 'before' | 'finish' | 'exception' | 'success';
    expandDepth?: number;
    limit?: number;
    timeoutMs?: number;
    maxOutputChars?: number;
  }): Promise<CommandExecutionSummary> {
    const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIMIT_COUNT, MAX_LIMIT_COUNT));
    const expandDepth = Math.max(
      1,
      Math.min(options.expandDepth ?? DEFAULT_EXPAND_DEPTH, MAX_EXPAND_DEPTH),
    );
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    const whenFlagMap: Record<NonNullable<typeof options.when>, string> = {
      before: '-b',
      finish: '-f',
      exception: '-e',
      success: '-s',
    };
    const whenFlag = whenFlagMap[options.when ?? 'finish'];
    const express = options.express?.trim() || '{params,returnObj,throwExp}';

    const parts = [
      'watch',
      whenFlag,
      '-n',
      String(limit),
      '-x',
      String(expandDepth),
      options.classPattern.trim(),
      options.methodPattern.trim(),
      `'${express}'`,
    ];

    if (options.condition?.trim()) {
      parts.push(`'${options.condition.trim()}'`);
    }

    return this.execGuarded(parts.join(' '), {
      timeoutMs,
      maxOutputChars: options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS,
    });
  }

  public async inspectBean(options: {
    className: string;
    limit?: number;
    expandDepth?: number;
    classLoaderHash?: string;
    timeoutMs?: number;
    maxOutputChars?: number;
  }): Promise<CommandExecutionSummary> {
    const className = options.className.trim();
    if (!/^[a-zA-Z_$][a-zA-Z0-9_$.]*$/.test(className)) {
      throw new GuardrailError(
        'INVALID_COMMAND',
        `Invalid className "${className}". Provide an exact fully-qualified Java class name without wildcards.`,
      );
    }

    const forbiddenPrefixes = ['java.', 'javax.', 'sun.', 'jdk.', 'com.sun.'];
    if (forbiddenPrefixes.some((prefix) => className.startsWith(prefix))) {
      throw new GuardrailError(
        'BLOCKED_COMMAND',
        `Inspecting JDK core class "${className}" via vmtool is blocked to avoid heavy JVMTI heap scans. Target an application/Spring bean class instead.`,
      );
    }

    const limit = Math.max(1, Math.min(options.limit ?? 1, 3));
    const expandDepth = Math.max(
      1,
      Math.min(options.expandDepth ?? DEFAULT_EXPAND_DEPTH, MAX_EXPAND_DEPTH),
    );
    const hashFlag = options.classLoaderHash?.trim()
      ? `-c ${options.classLoaderHash.trim()}`
      : '';

    if (hashFlag && !/^-c [a-fA-F0-9]+$/.test(hashFlag)) {
      throw new GuardrailError(
        'INVALID_COMMAND',
        `Invalid classLoaderHash "${options.classLoaderHash}". Expected a hex hash.`,
      );
    }

    // Strictly read-only vmtool invocation: --action getInstances without --express
    const cmd = [
      'vmtool',
      '--action',
      'getInstances',
      '--className',
      className,
      '--limit',
      String(limit),
      '-x',
      String(expandDepth),
      hashFlag,
    ]
      .filter(Boolean)
      .join(' ');

    return this.execGuarded(cmd, {
      allowUnsafe: true,
      readonlyOnly: false,
      timeoutMs: Math.min(options.timeoutMs ?? 10_000, 30_000),
      maxOutputChars: options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS,
    });
  }

  public async profileCpu(options: {
    durationSec?: number;
    event?: 'cpu' | 'alloc' | 'lock' | 'wall';
    topN?: number;
    includeThreads?: boolean;
    maxOutputChars?: number;
  } = {}): Promise<{
    event: string;
    durationSec: number;
    summary: CollapsedProfileSummary;
    output: string;
    truncated: boolean;
  }> {
    const durationSec = Math.max(2, Math.min(options.durationSec ?? 10, 60));
    const event = options.event ?? 'cpu';
    const topN = Math.max(1, Math.min(options.topN ?? 20, 50));

    const startCmd = [
      'profiler',
      'start',
      '--event',
      event,
      ...(options.includeThreads ? ['--threads'] : []),
    ].join(' ');

    await this.execGuarded(startCmd, { timeoutMs: 10_000 });

    await new Promise((resolve) => setTimeout(resolve, durationSec * 1_000));

    const tempFile = path.join(
      os.tmpdir(),
      `arthas-profile-${process.pid}-${Date.now()}.collapsed`,
    );
    const stopCmd = `profiler stop --format collapsed --file "${tempFile}"`;
    const stopRes = await this.execGuarded(stopCmd, {
      timeoutMs: 15_000,
      maxOutputChars: 200_000,
    });

    let collapsedText = '';
    if (existsSync(tempFile)) {
      try {
        collapsedText = await readFile(tempFile, 'utf8');
      } finally {
        await unlink(tempFile).catch(() => {});
      }
    } else {
      collapsedText = stopRes.output;
    }

    const summary = aggregateCollapsedStacks(collapsedText, topN);
    const header = `CPU/Profiler summary (event=${event}, duration=${durationSec}s):\n`;
    const fullText =
      summary.totalSamples > 0
        ? `${header}${summary.formatted}`
        : `${header}No collapsed stack samples parsed.\nRaw profiler output:\n${stopRes.output}`;

    const truncated = truncateOutput(
      fullText,
      options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS,
    );

    return {
      event,
      durationSec,
      summary,
      output: truncated.text,
      truncated: truncated.truncated,
    };
  }
}
