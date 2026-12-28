import test from 'node:test';
import assert from 'node:assert/strict';
import { bindAutosaveLifecycle } from '../../www/src/platform/autosave-lifecycle.mjs';

function setup(flush, onError = () => {}) {
  let closeHandler;
  let confirmations = 0;
  const coordinator = { flush };
  const desktopBridge = {
    onFlushBeforeClose(callback) {
      closeHandler = callback;
      return () => { closeHandler = null; };
    },
    confirmFlushComplete() { confirmations++; },
  };
  const cleanup = bindAutosaveLifecycle({
    coordinator,
    desktopBridge,
    documentRef: null,
    windowRef: null,
    onError,
  });
  return {
    close: () => closeHandler(),
    confirmations: () => confirmations,
    cleanup,
  };
}

test('desktop close is acknowledged only after autosave flush succeeds', async () => {
  const reasons = [];
  const harness = setup(async ({ reason }) => { reasons.push(reason); });
  await harness.close();
  assert.deepEqual(reasons, ['desktop-window-close']);
  assert.equal(harness.confirmations(), 1);
  harness.cleanup();
});

test('desktop close is not acknowledged when autosave flush fails', async () => {
  const errors = [];
  const failure = new Error('disk unavailable');
  const harness = setup(async () => { throw failure; }, (error, reason) => errors.push({ error, reason }));
  await harness.close();
  assert.equal(harness.confirmations(), 0);
  assert.deepEqual(errors, [{ error: failure, reason: 'desktop-window-close' }]);
  harness.cleanup();
});

test('desktop close waits for an already-running background flush', async () => {
  let visibilityHandler;
  let resolveFlush;
  let calls = 0;
  let closeHandler;
  let confirmations = 0;
  const documentRef = {
    visibilityState: 'hidden',
    addEventListener(name, callback) { if (name === 'visibilitychange') visibilityHandler = callback; },
    removeEventListener() {},
  };
  const desktopBridge = {
    onFlushBeforeClose(callback) { closeHandler = callback; return () => {}; },
    confirmFlushComplete() { confirmations++; },
  };
  const coordinator = {
    flush() {
      calls++;
      return new Promise(resolve => { resolveFlush = resolve; });
    },
  };
  const cleanup = bindAutosaveLifecycle({
    coordinator, desktopBridge, documentRef, windowRef: null,
  });
  visibilityHandler();
  assert.equal(calls, 1);
  const closing = closeHandler();
  await Promise.resolve();
  assert.equal(confirmations, 0);
  resolveFlush();
  await closing;
  assert.equal(calls, 1);
  assert.equal(confirmations, 1);
  cleanup();
});

test('desktop close does not acknowledge a failed background flush', async () => {
  let visibilityHandler;
  let closeHandler;
  let confirmations = 0;
  const failure = new Error('background flush failed');
  const documentRef = {
    visibilityState: 'hidden',
    addEventListener(name, callback) { if (name === 'visibilitychange') visibilityHandler = callback; },
    removeEventListener() {},
  };
  const desktopBridge = {
    onFlushBeforeClose(callback) { closeHandler = callback; return () => {}; },
    confirmFlushComplete() { confirmations++; },
  };
  const coordinator = { async flush() { throw failure; } };
  const errors = [];
  const cleanup = bindAutosaveLifecycle({
    coordinator, desktopBridge, documentRef, windowRef: null,
    onError(error, reason) { errors.push({ error, reason }); },
  });
  visibilityHandler();
  await closeHandler();
  assert.equal(confirmations, 0);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, failure);
  cleanup();
});
