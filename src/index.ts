#!/usr/bin/env node
import { runCli } from './cli/commands.js';
import { startMcpStdioServer } from './mcp/server.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args[0] === 'mcp') {
    startMcpStdioServer();
    return;
  }

  const exitCode = await runCli(args);
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
