import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreRecoverySnapshot } from '../../www/src/platform/legacy-editor-autosave.mjs';

test('recovery candidate is dismissed only after applying the recovered project succeeds', async () => {
  const events = [];
  const snapshot = { contents: '{"id":"recovered"}' };
  const result = await restoreRecoverySnapshot({
    snapshot,
    parse(contents) { events.push('parse'); return JSON.parse(contents); },
    apply(project) { events.push('apply:' + project.id); return { restored: true }; },
    dismiss(candidate) { events.push('dismiss:' + candidate.contents); },
  });
  assert.deepEqual(events, ['parse', 'apply:recovered', 'dismiss:{"id":"recovered"}']);
  assert.deepEqual(result, { restored: true });
});

test('failed recovery application does not dismiss the candidate', async () => {
  const events = [];
  const snapshot = { contents: '{"id":"recovered"}' };
  await assert.rejects(restoreRecoverySnapshot({
    snapshot,
    parse(contents) { events.push('parse'); return JSON.parse(contents); },
    apply() { events.push('apply'); throw new Error('UI restore failed'); },
    dismiss() { events.push('dismiss'); },
  }), /UI restore failed/);
  assert.deepEqual(events, ['parse', 'apply']);
});
