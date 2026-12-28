import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyGuardrails,
  BLOCKED_COMMANDS,
  GuardrailError,
  truncateOutput,
} from '../src/core/guardrails.js';

test('blocks all high-risk commands by default', () => {
  for (const cmd of BLOCKED_COMMANDS) {
    assert.throws(
      () => applyGuardrails(`${cmd} foo`),
      (err: unknown) => err instanceof GuardrailError && err.code === 'BLOCKED_COMMAND',
      `Expected ${cmd} to be blocked`,
    );
  }
});

test('allows high-risk commands only when allowUnsafe is true', () => {
  const guarded = applyGuardrails('ognl "@java.lang.System@getProperty(\'java.version\')"', {
    allowUnsafe: true,
  });
  assert.equal(guarded.baseCommand, 'ognl');
});

test('blocks mutating variants of read-only commands by default', () => {
  assert.throws(
    () => applyGuardrails('vmoption PrintGC true'),
    (err: unknown) => err instanceof GuardrailError && err.code === 'NOT_READONLY',
  );
  assert.throws(
    () => applyGuardrails('tt -p -i 1000'),
    (err: unknown) => err instanceof GuardrailError && err.code === 'NOT_READONLY',
  );
  assert.throws(
    () => applyGuardrails('thread -n 3; ognl "1+1"'),
    (err: unknown) => err instanceof GuardrailError && err.code === 'UNSAFE_SYNTAX',
  );
  assert.throws(
    () => applyGuardrails('logger -n com.example --level debug'),
    (err: unknown) => err instanceof GuardrailError && err.code === 'NOT_READONLY',
  );
  assert.throws(
    () => applyGuardrails('logger -l info'),
    (err: unknown) => err instanceof GuardrailError && err.code === 'NOT_READONLY',
  );
});

test('allows read-only logger and mbean (with streaming guard on mbean -i)', () => {
  const loggerRead = applyGuardrails('logger -n com.example');
  assert.equal(loggerRead.baseCommand, 'logger');
  assert.equal(loggerRead.useAsyncSession, false);

  const mbeanOneShot = applyGuardrails('mbean java.lang:type=Threading');
  assert.equal(mbeanOneShot.baseCommand, 'mbean');
  assert.equal(mbeanOneShot.useAsyncSession, false);

  const mbeanStream = applyGuardrails('mbean -i 1000 java.lang:type=Threading');
  assert.equal(mbeanStream.useAsyncSession, true);
  assert.match(mbeanStream.command, /-n 3\b/);
});

test('injects -n and -x defaults and clamps excessive values on watch/trace', () => {
  const watchDefault = applyGuardrails("watch com.example.Demo run '{params}'");
  assert.equal(watchDefault.useAsyncSession, true);
  assert.match(watchDefault.command, /-n 3\b/);
  assert.match(watchDefault.command, /-x 2\b/);

  const watchClamped = applyGuardrails("watch -n 99 -x 8 com.example.Demo run '{params}'");
  assert.match(watchClamped.command, /-n 10\b/);
  assert.match(watchClamped.command, /-x 3\b/);
  assert.ok(watchClamped.warnings.some((w) => w.includes('Clamped -n')));
  assert.ok(watchClamped.warnings.some((w) => w.includes('Clamped -x')));

  const traceDefault = applyGuardrails('trace com.example.Demo run');
  assert.equal(traceDefault.useAsyncSession, true);
  assert.match(traceDefault.command, /-n 3\b/);
});

test('truncates long output with explicit notice', () => {
  const longText = 'A'.repeat(10_000);
  const res = truncateOutput(longText, 1_000);
  assert.equal(res.truncated, true);
  assert.equal(res.originalLength, 10_000);
  assert.ok(res.text.length <= 1_000);
  assert.match(res.text, /\[TRUNCATED:/);
});
