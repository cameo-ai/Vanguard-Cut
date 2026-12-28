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
