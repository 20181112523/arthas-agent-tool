import assert from 'node:assert/strict';
import test from 'node:test';
import { ArthasHttpClient } from '../src/core/arthas-client.js';
import { createConnector } from '../src/core/connector.js';
import { aggregateCollapsedStacks, DiagnosticService } from '../src/core/diagnostics.js';
import { parseJpsOutput } from '../src/core/jvm-processes.js';

test('aggregateCollapsedStacks sorts top-N hotspots and calculates percentages', () => {
  const sample = [
    'java/lang/Thread.run;com/example/Worker.loop;com/example/Parser.parse 60',
    'java/lang/Thread.run;com/example/Worker.loop;com/example/Parser.parse 15',
    'java/lang/Thread.run;com/example/DbClient.query 25',
  ].join('\n');

  const summary = aggregateCollapsedStacks(sample, 2);
  assert.equal(summary.totalSamples, 100);
  assert.equal(summary.uniqueStacks, 2);
  assert.equal(summary.topStacks[0]?.samples, 75);
  assert.equal(summary.topStacks[0]?.percentage, 75);
  assert.equal(summary.topStacks[1]?.samples, 25);
  assert.match(summary.formatted, /75% \| 75 samples/);
});

test('parseJpsOutput filters out Jps itself', () => {
  const stdout = [
    '12345 com.example.OrderApplication --server.port=8080',
    '67890 jdk.jcmd/sun.tools.jps.Jps -lv',
    '22222 org.apache.catalina.startup.Bootstrap start',
  ].join('\n');

  const procs = parseJpsOutput(stdout);
  assert.equal(procs.length, 2);
  assert.equal(procs[0]?.pid, 12345);
  assert.equal(procs[0]?.mainClass, 'com.example.OrderApplication');
  assert.equal(procs[1]?.pid, 22222);
});

test('DiagnosticService.healthSnapshot combines memory, thread -b, and top threads', async () => {
  const executedCommands: string[] = [];

  const fakeFetch: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body)) as { command?: string };
    if (payload.command) {
      executedCommands.push(payload.command);
    }
    return new Response(
      JSON.stringify({
        state: 'SUCCEEDED',
        body: { results: [{ type: 'info', message: `ok:${payload.command ?? ''}` }] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const service = new DiagnosticService({
    clientFactory: (url) => new ArthasHttpClient(url, fakeFetch),
  });

  const snapshot = await service.healthSnapshot({ topThreads: 4, sampleIntervalMs: 500 });
  assert.ok(executedCommands.includes('memory'));
  assert.ok(executedCommands.includes('thread -b'));
  assert.ok(executedCommands.includes('thread -n 4 -i 500'));
  assert.match(snapshot.output, /MEMORY & GC/);
  assert.match(snapshot.output, /BLOCKING \/ DEADLOCKED THREADS/);
  assert.match(snapshot.output, /TOP 4 CPU THREADS/);
});

test('Phase 2 connector types throw clear roadmap error', () => {
  assert.throws(() => createConnector('ssh'), /Phase 2/);
  assert.throws(() => createConnector('k8s'), /Phase 2/);
  assert.throws(() => createConnector('tunnel'), /Phase 2/);
});

test('DiagnosticService.inspectBean runs guarded read-only vmtool and blocks JDK core classes', async () => {
  const executed: string[] = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body)) as { command?: string };
    if (payload.command) {
      executed.push(payload.command);
    }
    return new Response(
      JSON.stringify({
        state: 'SUCCEEDED',
        body: { results: [{ type: 'vmtool', value: '@OrderService[timeout=3000]' }] },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  const service = new DiagnosticService({
    clientFactory: (url) => new ArthasHttpClient(url, fakeFetch),
  });

  await service.inspectBean({ className: 'com.example.OrderService', limit: 9, expandDepth: 5 });
  assert.equal(
    executed[0],
    'vmtool --action getInstances --className com.example.OrderService --limit 3 -x 3',
  );

  await assert.rejects(
    () => service.inspectBean({ className: 'java.lang.String' }),
    /JDK core class/,
  );
  await assert.rejects(
    () => service.inspectBean({ className: 'com.example.*' }),
    /Invalid className/,
  );
});
