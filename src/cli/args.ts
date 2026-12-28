export interface ParsedArgs {
  command?: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

const VALUE_FLAGS = new Set<string>([
  'host',
  'port',
  'pid',
  'timeout',
  'max-chars',
  'boot-jar',
  'arthas-version',
  'repo-mirror',
  'target',
]);

export function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (arg.startsWith('--')) {
      const body = arg.slice(2);
      const eq = body.indexOf('=');
      if (eq >= 0) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
      } else if (VALUE_FLAGS.has(body) && i + 1 < argv.length) {
        flags[body] = argv[i + 1]!;
        i += 1;
      } else {
        flags[body] = true;
      }
      continue;
    }

    if (arg.startsWith('-') && arg.length === 2) {
      const short = arg.slice(1);
      if (short === 'h') {
        flags.help = true;
      } else if (short === 'v') {
        flags.verbose = true;
      } else {
        flags[short] = true;
      }
      continue;
    }

    positionals.push(arg);
  }

  const [command, ...rest] = positionals;
  return {
    command,
    positionals: rest,
    flags,
  };
}

export function getStringFlag(
  flags: Record<string, string | boolean>,
  key: string,
): string | undefined {
  const value = flags[key];
  return typeof value === 'string' ? value : undefined;
}

export function getNumberFlag(
  flags: Record<string, string | boolean>,
  key: string,
): number | undefined {
  const str = getStringFlag(flags, key);
  if (str === undefined) {
    return undefined;
  }
  const num = Number.parseInt(str, 10);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid numeric value for --${key}: ${str}`);
  }
  return num;
}

export function getBoolFlag(flags: Record<string, string | boolean>, key: string): boolean {
  const value = flags[key];
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return value !== 'false' && value !== '0';
  }
  return false;
}
