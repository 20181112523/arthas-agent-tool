import {
  DEFAULT_EXPAND_DEPTH,
  DEFAULT_LIMIT_COUNT,
  DEFAULT_MAX_OUTPUT_CHARS,
  DEFAULT_TIMEOUT_MS,
  MAX_EXPAND_DEPTH,
  MAX_LIMIT_COUNT,
  MAX_TIMEOUT_MS,
} from './config.js';
import type { ArthasResultItem } from './arthas-client.js';

export const BLOCKED_COMMANDS = new Set<string>([
  'ognl',
  'redefine',
  'retransform',
  'heapdump',
  'stop',
  'mc',
  'vmtool',
]);

export const STREAMING_COMMANDS = new Set<string>([
  'watch',
  'trace',
  'stack',
  'tt',
  'dashboard',
  'monitor',
]);

export const READONLY_WHITELIST = new Set<string>([
  'version',
  'help',
  'dashboard',
  'thread',
  'jvm',
  'sysprop',
  'sysenv',
  'vmoption',
  'perfcounter',
  'memory',
  'mbean',
  'logger',
  'sc',
  'sm',
  'jad',
  'classloader',
  'getstatic',
  'watch',
  'trace',
  'stack',
  'monitor',
  'tt',
  'profiler',
  'pwd',
  'session',
  'options',
  'history',
]);

export class GuardrailError extends Error {
  public readonly code: 'BLOCKED_COMMAND' | 'NOT_READONLY' | 'INVALID_COMMAND' | 'UNSAFE_SYNTAX';

  public constructor(
    code: 'BLOCKED_COMMAND' | 'NOT_READONLY' | 'INVALID_COMMAND' | 'UNSAFE_SYNTAX',
    message: string,
  ) {
    super(message);
    this.name = 'GuardrailError';
    this.code = code;
  }
}

export interface GuardrailOptions {
  allowUnsafe?: boolean;
  readonlyOnly?: boolean;
  defaultLimit?: number;
  defaultExpand?: number;
  timeoutMs?: number;
  maxOutputChars?: number;
}

export interface GuardedCommand {
  originalCommand: string;
  command: string;
  baseCommand: string;
  warnings: string[];
  timeoutMs: number;
  useAsyncSession: boolean;
  maxOutputChars: number;
}

export function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < input.length) {
        current += input[i + 1]!;
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }

    if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }

    current += ch;
  }

  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

function hasUnsafeShellOperators(raw: string): boolean {
  // Strip single/double quoted strings before checking for shell chaining / redirection
  const stripped = raw.replace(/'(?:\\.|[^'])*'|"(?:\\.|[^"])*"/g, '""');
  return /(?:&&|\|\||;|`|\$\(|>>?|<|\r|\n)/.test(stripped);
}

function clampFlagValue(
  tokens: string[],
  flag: string,
  defaultValue: number,
  maxValue: number,
  warnings: string[],
): string[] {
  const result = [...tokens];
  let foundIndex = -1;

  for (let i = 1; i < result.length; i += 1) {
    const tok = result[i]!;
    if (tok === flag) {
      foundIndex = i;
      break;
    }
    if (tok.startsWith(`${flag}=`)) {
      const parsed = Number.parseInt(tok.slice(flag.length + 1), 10);
      if (Number.isNaN(parsed) || parsed <= 0) {
        result[i] = `${flag}=${defaultValue}`;
        warnings.push(`Replaced invalid ${flag} with ${flag}=${defaultValue}`);
      } else if (parsed > maxValue) {
        result[i] = `${flag}=${maxValue}`;
        warnings.push(`Clamped ${flag} from ${parsed} to max ${maxValue}`);
      }
      return result;
    }
  }

  if (foundIndex >= 0) {
    const next = result[foundIndex + 1];
    const parsed = next !== undefined ? Number.parseInt(next, 10) : Number.NaN;
    if (next === undefined || Number.isNaN(parsed) || parsed <= 0) {
      result.splice(foundIndex + 1, next === undefined ? 0 : 1, String(defaultValue));
      warnings.push(`Set missing/invalid ${flag} to ${defaultValue}`);
    } else if (parsed > maxValue) {
      result[foundIndex + 1] = String(maxValue);
      warnings.push(`Clamped ${flag} from ${parsed} to max ${maxValue}`);
    }
    return result;
  }

  // Insert right after the base command so positional args stay intact
  result.splice(1, 0, flag, String(defaultValue));
  warnings.push(`Injected ${flag} ${defaultValue} for safety`);
  return result;
}

function checkReadonlySubcommands(baseCommand: string, tokens: string[], allowUnsafe: boolean): void {
  if (allowUnsafe) {
    return;
  }

  const positional = tokens.slice(1).filter((t) => !t.startsWith('-'));

  if (baseCommand === 'vmoption' && positional.length >= 2) {
    throw new GuardrailError(
      'NOT_READONLY',
      'Modifying JVM options via "vmoption <name> <value>" is blocked in read-only mode. Pass --allow-unsafe to permit.',
    );
  }

  if (baseCommand === 'options' && positional.length >= 2) {
    throw new GuardrailError(
      'NOT_READONLY',
      'Modifying Arthas options via "options <name> <value>" is blocked in read-only mode. Pass --allow-unsafe to permit.',
    );
  }

  if (baseCommand === 'tt' && tokens.some((t) => t === '-p' || t === '--play')) {
    throw new GuardrailError(
      'NOT_READONLY',
      'Replaying invocations via "tt -p/--play" has side effects and is blocked in read-only mode. Pass --allow-unsafe to permit.',
    );
  }

  if (baseCommand === 'sysprop' && positional.length >= 2) {
    throw new GuardrailError(
      'NOT_READONLY',
      'Modifying system properties via "sysprop <key> <value>" is blocked in read-only mode. Pass --allow-unsafe to permit.',
    );
  }

  if (
    baseCommand === 'logger' &&
    tokens.some(
      (t) =>
        t === '-l' ||
        t === '--level' ||
        t.startsWith('-l=') ||
        t.startsWith('--level='),
    )
  ) {
    throw new GuardrailError(
      'NOT_READONLY',
      'Modifying log levels via "logger -l/--level" is blocked in read-only mode. Pass --allow-unsafe to permit.',
    );
  }
}

export function applyGuardrails(
  rawCommand: string,
  options: GuardrailOptions = {},
): GuardedCommand {
  const trimmed = rawCommand.trim();
  if (!trimmed) {
    throw new GuardrailError('INVALID_COMMAND', 'Command must not be empty.');
  }

  const allowUnsafe = Boolean(options.allowUnsafe);
  const readonlyOnly = options.readonlyOnly ?? !allowUnsafe;

  if (!allowUnsafe && hasUnsafeShellOperators(trimmed)) {
    throw new GuardrailError(
      'UNSAFE_SYNTAX',
      'Command contains disallowed chaining or redirection operators (;, &&, ||, >, <, newlines).',
    );
  }

  // Split pipeline if present so we validate the main command and ensure no blocked command is chained
  const pipeIndex = findUnquotedPipe(trimmed);
  const mainSegment = pipeIndex >= 0 ? trimmed.slice(0, pipeIndex).trim() : trimmed;
  const pipeSuffix = pipeIndex >= 0 ? trimmed.slice(pipeIndex) : '';

  let tokens = tokenizeCommand(mainSegment);
  if (tokens.length === 0) {
    throw new GuardrailError('INVALID_COMMAND', 'Command must not be empty.');
  }

  const baseCommand = tokens[0]!.toLowerCase();

  if (BLOCKED_COMMANDS.has(baseCommand) && !allowUnsafe) {
    throw new GuardrailError(
      'BLOCKED_COMMAND',
      `Command "${baseCommand}" is blocked by default safety guardrails (mutating or high-impact). Re-run with --allow-unsafe if explicitly intended.`,
    );
  }

  if (readonlyOnly && !READONLY_WHITELIST.has(baseCommand)) {
    throw new GuardrailError(
      'NOT_READONLY',
      `Command "${baseCommand}" is not in the read-only whitelist. Allowed: ${[...READONLY_WHITELIST].join(', ')}.`,
    );
  }

  checkReadonlySubcommands(baseCommand, tokens, allowUnsafe);

  const warnings: string[] = [];
  const isStreamingMbean =
    baseCommand === 'mbean' &&
    tokens.some(
      (t) => t === '-i' || t === '--interval' || t.startsWith('-i=') || t.startsWith('--interval='),
    );
  const isStreaming = STREAMING_COMMANDS.has(baseCommand) || isStreamingMbean;

  if (isStreaming) {
    const defaultLimit = Math.min(options.defaultLimit ?? DEFAULT_LIMIT_COUNT, MAX_LIMIT_COUNT);
    tokens = clampFlagValue(tokens, '-n', defaultLimit, MAX_LIMIT_COUNT, warnings);
  }

  if (baseCommand === 'watch') {
    const defaultExpand = Math.min(options.defaultExpand ?? DEFAULT_EXPAND_DEPTH, MAX_EXPAND_DEPTH);
    tokens = clampFlagValue(tokens, '-x', defaultExpand, MAX_EXPAND_DEPTH, warnings);
  }

  const requestedTimeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs = Math.min(Math.max(requestedTimeout, 1_000), MAX_TIMEOUT_MS);
  if (requestedTimeout > MAX_TIMEOUT_MS) {
    warnings.push(`Clamped timeoutMs from ${requestedTimeout} to max ${MAX_TIMEOUT_MS}`);
  }

  const maxOutputChars = Math.max(options.maxOutputChars ?? DEFAULT_MAX_OUTPUT_CHARS, 500);
  const rebuiltMain = tokens.join(' ');
  const finalCommand = pipeSuffix ? `${rebuiltMain} ${pipeSuffix.trim()}` : rebuiltMain;

  return {
    originalCommand: trimmed,
    command: finalCommand,
    baseCommand,
    warnings,
    timeoutMs,
    useAsyncSession: isStreaming,
    maxOutputChars,
  };
}

function findUnquotedPipe(input: string): number {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!;
    if (quote) {
      if (ch === '\\') {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '|') {
      return i;
    }
  }
  return -1;
}

const ANSI_PATTERN = /\x1B\[[0-?]*[ -/]*[@-~]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

function compactObject(value: unknown): string {
  if (typeof value === 'string') {
    return stripAnsi(value).trim();
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export function formatArthasResults(results: ArthasResultItem[]): string {
  if (results.length === 0) {
    return '(no output)';
  }

  const sections: string[] = [];

  for (const item of results) {
    const type = item.type ?? 'unknown';

    if (type === 'status') {
      const code = item.statusCode;
      const msg = typeof item.message === 'string' ? item.message.trim() : '';
      if (code !== undefined && code !== 0) {
        sections.push(`[status=${code}] ${msg || 'Command exited with non-zero status'}`);
      } else if (msg) {
        sections.push(`[status] ${msg}`);
      }
      continue;
    }

    if (type === 'enhancer') {
      const effect = item.effect as { classCount?: number; methodCount?: number; cost?: number } | undefined;
      if (effect) {
        sections.push(
          `[enhancer] affected classes=${effect.classCount ?? 0}, methods=${effect.methodCount ?? 0}, cost=${effect.cost ?? 0}ms`,
        );
      }
      continue;
    }

    if (type === 'jad' && typeof item.source === 'string') {
      const header = typeof item.classInfo === 'object' && item.classInfo !== null
        ? `// class: ${JSON.stringify(item.classInfo)}`
        : '';
      sections.push([header, stripAnsi(item.source)].filter(Boolean).join('\n'));
      continue;
    }

    if (typeof item.message === 'string' && Object.keys(item).length <= 3) {
      sections.push(stripAnsi(item.message));
      continue;
    }

    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(item)) {
      if (k === 'jobId') {
        continue;
      }
      cleaned[k] = typeof v === 'string' ? stripAnsi(v) : v;
    }
    sections.push(compactObject(cleaned));
  }

  const joined = sections
    .filter((s) => s.trim().length > 0)
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return joined || '(no output)';
}

export interface TruncationResult {
  text: string;
  truncated: boolean;
  originalLength: number;
}

export function truncateOutput(
  text: string,
  maxChars: number = DEFAULT_MAX_OUTPUT_CHARS,
): TruncationResult {
  if (text.length <= maxChars) {
    return { text, truncated: false, originalLength: text.length };
  }

  const notice = `\n\n[TRUNCATED: original ${text.length} chars, showing first ${maxChars} chars]`;
  const sliceLen = Math.max(0, maxChars - notice.length);
  return {
    text: text.slice(0, sliceLen) + notice,
    truncated: true,
    originalLength: text.length,
  };
}
