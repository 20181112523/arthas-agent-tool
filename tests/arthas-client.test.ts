import assert from 'node:assert/strict';
import test from 'node:test';
import { ArthasHttpClient } from '../src/core/arthas-client.js';

function makeJsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('ArthasHttpClient executes sync commands via POST /api', async () => {
  const calls: Array<Record<string, unknown>> = [];
  const fakeFetch: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    calls.push(payload);
    return makeJsonResponse({
      state: 'SUCCEEDED',
      body: {
        results: [{ type: 'version', version: '4.3.6' }],
      },
    });
  };

  const client = new ArthasHttpClient('http://127.0.0.1:8563/api', fakeFetch);
  const res = await client.exec('version');

  assert.equal(res.state, 'SUCCEEDED');
  assert.equal(res.timedOut, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.action, 'exec');
  assert.equal(calls[0]?.command, 'version');
});

test('ArthasHttpClient automatically interrupts job and closes session on async timeout', async () => {
  const actions: string[] = [];

  const fakeFetch: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body)) as Record<string, unknown>;
    const action = String(payload.action);
    actions.push(action);

    if (action === 'init_session') {
      return makeJsonResponse({ state: 'SUCCEEDED', sessionId: 's-1', consumerId: 'c-1' });
    }
    if (action === 'async_exec') {
      return makeJsonResponse({ state: 'SCHEDULED', body: { jobId: 7 } });
    }
    if (action === 'pull_results') {
      return makeJsonResponse({
        state: 'SUCCEEDED',
        body: { jobStatus: 'RUNNING', results: [{ type: 'watch', value: 'partial' }] },
      });
    }
    if (action === 'interrupt_job') {
      return makeJsonResponse({ state: 'SUCCEEDED' });
    }
    if (action === 'close_session') {
      return makeJsonResponse({ state: 'SUCCEEDED' });
    }
    throw new Error(`Unexpected action: ${action}`);
  };

  const client = new ArthasHttpClient('http://127.0.0.1:8563/api', fakeFetch);
  const res = await client.exec("watch -n 3 -x 2 com.Foo bar '{params}'", {
    useAsyncSession: true,
    timeoutMs: 120,
    pollIntervalMs: 30,
  });

  assert.equal(res.timedOut, true);
  assert.equal(res.interrupted, true);
  assert.ok(actions.includes('init_session'));
  assert.ok(actions.includes('async_exec'));
  assert.ok(actions.includes('interrupt_job'));
  assert.ok(actions.includes('close_session'));
  assert.ok(res.results.length >= 1);
});
