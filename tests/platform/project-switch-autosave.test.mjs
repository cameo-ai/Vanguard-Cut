import test from 'node:test';
import assert from 'node:assert/strict';
import { connectLegacyEditorAutosave } from '../../www/src/platform/legacy-editor-autosave.mjs';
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
