import type { Readable, Writable } from 'node:stream';

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type FramingMode = 'ndjson' | 'content-length';

export type RequestHandler = (
  request: JsonRpcRequest,
) => Promise<unknown> | unknown;

export class StdioJsonRpcTransport {
  private readonly input: Readable;
  private readonly output: Writable;
  private readonly handler: RequestHandler;
  private buffer = Buffer.alloc(0);
  private responseFraming: FramingMode = 'ndjson';
  private started = false;

  public constructor(input: Readable, output: Writable, handler: RequestHandler) {
    this.input = input;
    this.output = output;
    this.handler = handler;
  }

  public start(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.input.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      this.buffer = Buffer.concat([this.buffer, buf]);
      this.drainBuffer();
    });
  }

  public send(message: JsonRpcResponse): void {
    const payload = JSON.stringify(message);
    if (this.responseFraming === 'content-length') {
      const byteLength = Buffer.byteLength(payload, 'utf8');
      this.output.write(`Content-Length: ${byteLength}\r\n\r\n${payload}`);
    } else {
      this.output.write(`${payload}\n`);
    }
  }

  private drainBuffer(): void {
    while (this.buffer.length > 0) {
      // Skip leading CR/LF whitespace between messages
      let start = 0;
      while (
        start < this.buffer.length &&
        (this.buffer[start] === 0x0a || this.buffer[start] === 0x0d)
      ) {
        start += 1;
      }
      if (start > 0) {
        this.buffer = this.buffer.subarray(start);
      }
      if (this.buffer.length === 0) {
        return;
      }

      // Check for Content-Length header framing
      const headPreview = this.buffer.subarray(0, Math.min(32, this.buffer.length)).toString('ascii');
      if (/^Content-Length:/i.test(headPreview)) {
        const headerEnd = this.buffer.indexOf('\r\n\r\n');
        if (headerEnd < 0) {
          return;
        }
        const headerText = this.buffer.subarray(0, headerEnd).toString('ascii');
        const match = /Content-Length:\s*(\d+)/i.exec(headerText);
        if (!match) {
          this.buffer = this.buffer.subarray(headerEnd + 4);
          continue;
        }
        const length = Number.parseInt(match[1]!, 10);
        const bodyStart = headerEnd + 4;
        if (this.buffer.length < bodyStart + length) {
          return;
        }
        const bodyText = this.buffer.subarray(bodyStart, bodyStart + length).toString('utf8');
        this.buffer = this.buffer.subarray(bodyStart + length);
        this.responseFraming = 'content-length';
        void this.dispatchRaw(bodyText);
        continue;
      }

      // Otherwise treat as NDJSON (standard MCP stdio framing)
      const nlIndex = this.buffer.indexOf(0x0a);
      if (nlIndex < 0) {
        return;
      }
      const line = this.buffer.subarray(0, nlIndex).toString('utf8').trim();
      this.buffer = this.buffer.subarray(nlIndex + 1);
      if (!line) {
        continue;
      }
      this.responseFraming = 'ndjson';
      void this.dispatchRaw(line);
    }
  }

  private async dispatchRaw(rawText: string): Promise<void> {
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(rawText) as JsonRpcRequest;
    } catch (error) {
      this.send({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: `Parse error: ${error instanceof Error ? error.message : String(error)}`,
        },
      });
      return;
    }

    const isNotification = parsed.id === undefined;

    try {
      const result = await this.handler(parsed);
      if (!isNotification) {
        this.send({
          jsonrpc: '2.0',
          id: parsed.id ?? null,
          result,
        });
      }
    } catch (error) {
      if (isNotification) {
        return;
      }
      const code =
        typeof (error as { code?: unknown })?.code === 'number'
          ? (error as { code: number }).code
          : -32603;
      this.send({
        jsonrpc: '2.0',
        id: parsed.id ?? null,
        error: {
          code,
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}
