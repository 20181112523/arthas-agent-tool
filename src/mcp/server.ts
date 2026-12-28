import type { Readable, Writable } from 'node:stream';
import { TOOL_NAME, TOOL_VERSION } from '../core/config.js';
import { DiagnosticService } from '../core/diagnostics.js';
import { StdioJsonRpcTransport, type JsonRpcRequest } from './protocol.js';
import { callMcpTool, MCP_TOOLS } from './tools.js';

const SUPPORTED_PROTOCOL_VERSION = '2024-11-05';

class RpcMethodError extends Error {
  public readonly code: number;

  public constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export function createMcpRequestHandler(service: DiagnosticService) {
  return async (request: JsonRpcRequest): Promise<unknown> => {
    switch (request.method) {
      case 'initialize': {
        const clientVersion =
          typeof request.params?.protocolVersion === 'string'
            ? request.params.protocolVersion
            : SUPPORTED_PROTOCOL_VERSION;
        return {
          protocolVersion: clientVersion,
          capabilities: {
            tools: {},
          },
          serverInfo: {
            name: TOOL_NAME,
            version: TOOL_VERSION,
          },
        };
      }

      case 'notifications/initialized':
      case 'notifications/cancelled':
        return undefined;

      case 'ping':
        return {};

      case 'tools/list':
        return {
          tools: MCP_TOOLS,
        };

      case 'tools/call': {
        const name = request.params?.name;
        if (typeof name !== 'string' || !name) {
          throw new RpcMethodError(-32602, 'Invalid params: "name" must be a non-empty string.');
        }
        const args =
          request.params?.arguments && typeof request.params.arguments === 'object'
            ? (request.params.arguments as Record<string, unknown>)
            : {};
        return callMcpTool(service, name, args);
      }

      default:
        throw new RpcMethodError(-32601, `Method not found: ${request.method}`);
    }
  };
}

export function startMcpStdioServer(options: {
  service?: DiagnosticService;
  input?: Readable;
  output?: Writable;
} = {}): StdioJsonRpcTransport {
  const service = options.service ?? new DiagnosticService();
  const input = options.input ?? process.stdin;
  const output = options.output ?? process.stdout;
  const transport = new StdioJsonRpcTransport(input, output, createMcpRequestHandler(service));
  transport.start();
  return transport;
}
