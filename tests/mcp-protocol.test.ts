import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import { DiagnosticService } from '../src/core/diagnostics.js';
import { startMcpStdioServer } from '../src/mcp/server.js';
import { MCP_TOOLS } from '../src/mcp/tools.js';

function readNextJsonLine(stream: PassThrough): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let buf = '';
    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const idx = buf.indexOf('\n');
      if (idx >= 0) {
        stream.off('data', onData);
        resolve(JSON.parse(buf.slice(0, idx)) as Record<string, unknown>);
      }
    };
    stream.on('data', onData);
  });
}

test('MCP stdio server handles initialize, tools/list, and blocked tools/call over NDJSON', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const service = new DiagnosticService();

  startMcpStdioServer({ service, input, output });

  // 1. initialize
  const initPromise = readNextJsonLine(output);
  input.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' },
    })}\n`,
  );
  const initRes = await initPromise;
  assert.equal(initRes.id, 1);
  assert.equal((initRes.result as { serverInfo?: { name?: string } })?.serverInfo?.name, 'arthas-agent-tool');

  // 2. tools/list
  const listPromise = readNextJsonLine(output);
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  const listRes = await listPromise;
  const tools = (listRes.result as { tools: Array<{ name: string }> }).tools;
  assert.equal(tools.length, MCP_TOOLS.length);
  assert.deepEqual(
    tools.map((t) => t.name),
    [
      'jvm_list_targets',
      'jvm_connect',
      'jvm_health_snapshot',
      'jvm_inspect_class',
      'jvm_trace_slow',
      'jvm_watch_method',
      'jvm_profile_cpu',
      'jvm_inspect_bean',
      'jvm_exec_readonly',
    ],
  );

  // 3. tools/call with blocked command -> returns isError: true with BLOCKED_COMMAND
  const callPromise = readNextJsonLine(output);
  input.write(
    `${JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'jvm_exec_readonly',
        arguments: { command: 'heapdump /tmp/dump.hprof' },
      },
    })}\n`,
  );
  const callRes = await callPromise;
  const callResult = callRes.result as { isError?: boolean; content: Array<{ text: string }> };
  assert.equal(callResult.isError, true);
  assert.match(callResult.content[0]?.text ?? '', /BLOCKED:BLOCKED_COMMAND/);
});
