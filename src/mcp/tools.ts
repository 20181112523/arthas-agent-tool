import { DiagnosticService } from '../core/diagnostics.js';
import { GuardrailError } from '../core/guardrails.js';

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface McpToolCallResult {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
}

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: 'jvm_list_targets',
    description:
      'List local Java (JVM) processes via jps and check whether the local Arthas HTTP API endpoint is reachable.',
    inputSchema: {
      type: 'object',
      properties: {
        verbose: {
          type: 'boolean',
          description: 'Include JVM arguments (jps -lv). Defaults to false.',
        },
      },
    },
  },
  {
    name: 'jvm_connect',
    description:
      'Attach Arthas 4.3.6 silently to a local JVM PID (auto-downloading arthas-boot.jar if needed) or connect to an already-running local Arthas HTTP API endpoint.',
    inputSchema: {
      type: 'object',
      properties: {
        pid: {
          type: 'integer',
          description: 'Local JVM process ID to attach to. Omit if Arthas HTTP API is already running.',
        },
        host: {
          type: 'string',
          description: 'Arthas HTTP API host. Defaults to 127.0.0.1.',
        },
        port: {
          type: 'integer',
          description: 'Arthas HTTP API port. Defaults to 8563.',
        },
        skipAttach: {
          type: 'boolean',
          description: 'Skip launching arthas-boot.jar and directly verify HTTP API connectivity.',
        },
      },
    },
  },
  {
    name: 'jvm_health_snapshot',
    description:
      'Collect a compact JVM health snapshot combining memory/GC stats, deadlock/blocking thread check (thread -b), and top CPU-consuming threads.',
    inputSchema: {
      type: 'object',
      properties: {
        topThreads: {
          type: 'integer',
          description: 'Number of top CPU threads to inspect (1-20, default 5).',
        },
        sampleIntervalMs: {
          type: 'integer',
          description: 'CPU sampling interval in milliseconds (200-5000, default 1000).',
        },
      },
    },
  },
  {
    name: 'jvm_inspect_class',
    description:
      'Inspect a loaded JVM class: combines sc -d (metadata & classloader hash), sm (methods), optional method-scoped jad decompilation, and optional classloader tree.',
    inputSchema: {
      type: 'object',
      properties: {
        classPattern: {
          type: 'string',
          description: 'Fully-qualified class name or wildcard pattern (e.g. com.example.OrderService).',
        },
        methodName: {
          type: 'string',
          description: 'Optional method name to filter sm and scope jad decompilation.',
        },
        includeSource: {
          type: 'boolean',
          description: 'Decompile via jad --source-only. Defaults to true when methodName is provided.',
        },
        includeClassLoader: {
          type: 'boolean',
          description: 'Include classloader -l summary to diagnose classloader conflicts.',
        },
        classLoaderHash: {
          type: 'string',
          description: 'Optional classloader hash (-c) when multiple classloaders load the same class.',
        },
      },
      required: ['classPattern'],
    },
  },
  {
    name: 'jvm_trace_slow',
    description:
      'Trace slow method calls with mandatory #cost threshold, invocation limit (-n, default 3, max 10), and automatic timeout job interruption.',
    inputSchema: {
      type: 'object',
      properties: {
        classPattern: {
          type: 'string',
          description: 'Target class name or pattern.',
        },
        methodPattern: {
          type: 'string',
          description: 'Target method name or pattern.',
        },
        minCostMs: {
          type: 'number',
          description: 'Minimum execution time in milliseconds (#cost>minCostMs). Defaults to 100.',
        },
        limit: {
          type: 'integer',
          description: 'Maximum captured invocations (-n, default 3, max 10).',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Timeout in milliseconds before auto-interrupting the job (default 15000).',
        },
        skipJdkMethod: {
          type: 'boolean',
          description: 'Skip JDK internal methods in trace tree. Defaults to true.',
        },
      },
      required: ['classPattern', 'methodPattern'],
    },
  },
  {
    name: 'jvm_watch_method',
    description:
      'Watch method arguments, return values, and exceptions with mandatory -n (default 3, max 10), -x depth (default 2, max 3), output truncation, and timeout auto-interrupt.',
    inputSchema: {
      type: 'object',
      properties: {
        classPattern: {
          type: 'string',
          description: 'Target class name or pattern.',
        },
        methodPattern: {
          type: 'string',
          description: 'Target method name or pattern.',
        },
        express: {
          type: 'string',
          description: 'OGNL watch expression (default "{params,returnObj,throwExp}").',
        },
        condition: {
          type: 'string',
          description: 'Optional condition expression (e.g. "params[0] != null").',
        },
        when: {
          type: 'string',
          enum: ['before', 'finish', 'exception', 'success'],
          description: 'Observation point (-b/-f/-e/-s). Defaults to "finish".',
        },
        expandDepth: {
          type: 'integer',
          description: 'Object expansion depth (-x, default 2, max 3).',
        },
        limit: {
          type: 'integer',
          description: 'Maximum captured invocations (-n, default 3, max 10).',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Timeout in milliseconds before auto-interrupting the job (default 15000).',
        },
      },
      required: ['classPattern', 'methodPattern'],
    },
  },
  {
    name: 'jvm_profile_cpu',
    description:
      'Run async-profiler via Arthas for N seconds and return a compact Top-N hotspot stack summary aggregated from collapsed output.',
    inputSchema: {
      type: 'object',
      properties: {
        durationSec: {
          type: 'integer',
          description: 'Sampling duration in seconds (2-60, default 10).',
        },
        event: {
          type: 'string',
          enum: ['cpu', 'alloc', 'lock', 'wall'],
          description: 'Profiling event type. Defaults to "cpu".',
        },
        topN: {
          type: 'integer',
          description: 'Number of hottest stacks to return (1-50, default 20).',
        },
        includeThreads: {
          type: 'boolean',
          description: 'Group samples by thread (--threads). Defaults to false.',
        },
      },
    },
  },
  {
    name: 'jvm_inspect_bean',
    description:
      'Safely inspect live instances of a Spring Bean or application singleton in heap via read-only vmtool getInstances (no --express, limit 1-3, expand depth 1-3, blocks JDK core classes).',
    inputSchema: {
      type: 'object',
      properties: {
        className: {
          type: 'string',
          description: 'Exact fully-qualified Java class name of the Bean/singleton (no wildcards, e.g. com.example.OrderService).',
        },
        limit: {
          type: 'integer',
          description: 'Maximum instances to return (1-3, default 1).',
        },
        expandDepth: {
          type: 'integer',
          description: 'Object field expansion depth (-x, 1-3, default 2).',
        },
        classLoaderHash: {
          type: 'string',
          description: 'Optional hex classloader hash (-c) if multiple classloaders exist.',
        },
      },
      required: ['className'],
    },
  },
  {
    name: 'jvm_exec_readonly',
    description:
      'Execute a whitelisted read-only Arthas diagnostic command with automatic safety guardrails (blocks mutating commands, injects -n/-x/timeout, truncates output).',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Read-only Arthas command (e.g. "jvm", "sysprop", "thread -n 3", "sc -d *Controller").',
        },
        timeoutMs: {
          type: 'integer',
          description: 'Timeout in milliseconds (default 15000, max 120000).',
        },
        maxOutputChars: {
          type: 'integer',
          description: 'Maximum output characters (default 8000).',
        },
      },
      required: ['command'],
    },
  },
];

function asString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`Parameter "${field}" must be a non-empty string.`);
  }
  return value;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asOptionalBool(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

export async function callMcpTool(
  service: DiagnosticService,
  name: string,
  args: Record<string, unknown> = {},
): Promise<McpToolCallResult> {
  try {
    switch (name) {
      case 'jvm_list_targets': {
        const res = await service.listTargets(asOptionalBool(args.verbose) ?? false);
        return {
          content: [{ type: 'text', text: JSON.stringify(res, null, 2) }],
        };
      }

      case 'jvm_connect': {
        const endpoint = await service.connect({
          pid: asOptionalNumber(args.pid),
          host: asOptionalString(args.host),
          port: asOptionalNumber(args.port),
          skipAttach: asOptionalBool(args.skipAttach),
        });
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                { connected: true, endpoint, status: service.getConnector().describe() },
                null,
                2,
              ),
            },
          ],
        };
      }

      case 'jvm_health_snapshot': {
        const res = await service.healthSnapshot({
          topThreads: asOptionalNumber(args.topThreads),
          sampleIntervalMs: asOptionalNumber(args.sampleIntervalMs),
        });
        return {
          content: [{ type: 'text', text: res.output }],
        };
      }

      case 'jvm_inspect_class': {
        const res = await service.inspectClass({
          classPattern: asString(args.classPattern, 'classPattern'),
          methodName: asOptionalString(args.methodName),
          includeSource: asOptionalBool(args.includeSource),
          includeClassLoader: asOptionalBool(args.includeClassLoader),
          classLoaderHash: asOptionalString(args.classLoaderHash),
        });
        return {
          content: [{ type: 'text', text: res.output }],
        };
      }

      case 'jvm_trace_slow': {
        const res = await service.traceSlow({
          classPattern: asString(args.classPattern, 'classPattern'),
          methodPattern: asString(args.methodPattern, 'methodPattern'),
          minCostMs: asOptionalNumber(args.minCostMs),
          limit: asOptionalNumber(args.limit),
          timeoutMs: asOptionalNumber(args.timeoutMs),
          skipJdkMethod: asOptionalBool(args.skipJdkMethod),
        });
        const header = res.warnings.length > 0 ? `[guardrails] ${res.warnings.join('; ')}\n\n` : '';
        return {
          content: [{ type: 'text', text: `${header}${res.output}` }],
        };
      }

      case 'jvm_watch_method': {
        const when = asOptionalString(args.when) as
          | 'before'
          | 'finish'
          | 'exception'
          | 'success'
          | undefined;
        const res = await service.watchMethod({
          classPattern: asString(args.classPattern, 'classPattern'),
          methodPattern: asString(args.methodPattern, 'methodPattern'),
          express: asOptionalString(args.express),
          condition: asOptionalString(args.condition),
          when,
          expandDepth: asOptionalNumber(args.expandDepth),
          limit: asOptionalNumber(args.limit),
          timeoutMs: asOptionalNumber(args.timeoutMs),
        });
        const header = res.warnings.length > 0 ? `[guardrails] ${res.warnings.join('; ')}\n\n` : '';
        return {
          content: [{ type: 'text', text: `${header}${res.output}` }],
        };
      }

      case 'jvm_profile_cpu': {
        const event = asOptionalString(args.event) as 'cpu' | 'alloc' | 'lock' | 'wall' | undefined;
        const res = await service.profileCpu({
          durationSec: asOptionalNumber(args.durationSec),
          event,
          topN: asOptionalNumber(args.topN),
          includeThreads: asOptionalBool(args.includeThreads),
        });
        return {
          content: [{ type: 'text', text: res.output }],
        };
      }

      case 'jvm_inspect_bean': {
        const res = await service.inspectBean({
          className: asString(args.className, 'className'),
          limit: asOptionalNumber(args.limit),
          expandDepth: asOptionalNumber(args.expandDepth),
          classLoaderHash: asOptionalString(args.classLoaderHash),
        });
        return {
          content: [{ type: 'text', text: res.output }],
        };
      }

      case 'jvm_exec_readonly': {
        const res = await service.execGuarded(asString(args.command, 'command'), {
          allowUnsafe: false,
          readonlyOnly: true,
          timeoutMs: asOptionalNumber(args.timeoutMs),
          maxOutputChars: asOptionalNumber(args.maxOutputChars),
        });
        const header = res.warnings.length > 0 ? `[guardrails] ${res.warnings.join('; ')}\n\n` : '';
        return {
          content: [{ type: 'text', text: `${header}${res.output}` }],
        };
      }

      default:
        return {
          isError: true,
          content: [{ type: 'text', text: `Unknown tool: ${name}` }],
        };
    }
  } catch (error) {
    const prefix = error instanceof GuardrailError ? `[BLOCKED:${error.code}] ` : '';
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: `${prefix}${error instanceof Error ? error.message : String(error)}`,
        },
      ],
    };
  }
}
