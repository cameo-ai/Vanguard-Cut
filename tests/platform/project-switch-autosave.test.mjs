import test from 'node:test';
import assert from 'node:assert/strict';
import { connectLegacyEditorAutosave, keepCurrentSession, restoreRecoverySnapshot } from '../../www/src/platform/legacy-editor-autosave.mjs';
import { createProject, serializeProject } from '../../www/src/core/project-model.mjs';

test('opening another project first saves the pending edits of the current one', async t => {
  const writes = [];
  const nodes = new Map();
  const node = () => {
    const handlers = {};
    return {
      value: '', classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(name, handler) { handlers[name] = handler; },
      removeEventListener() {},
      emit(name) { handlers[name]?.({ target: this }); },
    };
  };
  const documentRef = {
    getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); },
    querySelector: () => null,
    querySelectorAll: () => [],
    dispatchEvent: () => true,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.document = documentRef;
  globalThis.vanguardDesktop = { autosave: {
    async writeRecoveryAtomic(record) { writes.push(JSON.parse(record.contents).name); },
    async writeProjectAtomic() {},
    async listRecoverySnapshots() { return []; },
  } };
  t.after(() => { delete globalThis.document; delete globalThis.vanguardDesktop; });

  const api = await connectLegacyEditorAutosave({ documentRef, windowRef: null });
  t.after(() => api.dispose());
  documentRef.getElementById('projectName').value = 'Edited before switching';
  documentRef.getElementById('projectName').emit('input');

  const next = serializeProject(createProject({ id: 'other-project', name: 'Other' }));
  await api.openProjectFile({ text: async () => next });
  await api.flush();

  assert.deepEqual(writes, ['Edited before switching', 'Other']);
});


test('recovery restore flushes the active project before applying and dismissing the candidate', async () => {
  const events = [];
  const snapshot = { contents: 'recovery-project', savedAt: '2026-12-28T00:00:00.000Z' };
  const result = await restoreRecoverySnapshot({
    snapshot,
    parse: contents => { events.push('parse'); return { contents }; },
    flush: async options => { events.push('flush:' + options.reason); },
    apply: project => { events.push('apply:' + project.contents); return 'restored'; },
    dismiss: candidate => { events.push('dismiss:' + candidate.contents); },
  });

  assert.equal(result, 'restored');
  assert.deepEqual(events, [
    'parse',
    'flush:before-recovery-restore',
    'apply:recovery-project',
    'dismiss:recovery-project',
  ]);
});

test('failed recovery pre-restore flush leaves the active project and recovery candidate untouched', async () => {
  const events = [];
  const snapshot = { contents: 'recovery-project' };
  await assert.rejects(
    restoreRecoverySnapshot({
      snapshot,
      parse: contents => ({ contents }),
      flush: async () => { events.push('flush'); throw new Error('disk write failed'); },
      apply: () => { events.push('apply'); },
      dismiss: () => { events.push('dismiss'); },
    }),
    /disk write failed/,
  );
  assert.deepEqual(events, ['flush']);
});


test('keeping the current session flushes it before dismissing the recovery candidate', async () => {
  const events = [];
  const snapshot = { contents: 'older-recovery' };
  const kept = await keepCurrentSession({
    snapshot,
    flush: async options => { events.push('flush:' + options.reason); },
    dismiss: candidate => { events.push('dismiss:' + candidate.contents); },
  });
  assert.equal(kept, true);
  assert.deepEqual(events, ['flush:before-dismiss-recovery', 'dismiss:older-recovery']);
});

test('failed current-session flush does not dismiss the recovery candidate', async () => {
  const events = [];
  const snapshot = { contents: 'older-recovery' };
  await assert.rejects(
    keepCurrentSession({
      snapshot,
      flush: async () => { events.push('flush'); throw new Error('disk write failed'); },
      dismiss: () => { events.push('dismiss'); },
    }),
    /disk write failed/,
  );
  assert.deepEqual(events, ['flush']);
});
