const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createDesktopAutosaveStorage } = require('../../electron/autosave-storage.cjs');

function makeRecord(revision, name = 'Test project') {
  const projectId = 'desktop-adapter-test';
  return {
    projectId,
    revision,
    savedAt: new Date(0).toISOString(),
    contents: JSON.stringify({
      format: 'vanguard-cut',
      schemaVersion: 1,
      id: projectId,
      name,
    }),
  };
}

test('desktop adapter writes and lists verified recovery generations, retaining the newest set', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vanguard-autosave-'));
  try {
    const storage = createDesktopAutosaveStorage({ userDataPath: root, keepGenerations: 2 });
    await storage.writeRecoveryAtomic(makeRecord(1));
    await storage.writeRecoveryAtomic(makeRecord(2));
    await storage.writeRecoveryAtomic(makeRecord(3));
    const snapshots = await storage.listRecoverySnapshots('desktop-adapter-test');
    assert.deepEqual(snapshots.map(item => item.revision), [3, 2]);
    assert.equal(JSON.parse(snapshots[0].contents).name, 'Test project');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('desktop adapter atomically writes a validated .vcut project', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vanguard-project-'));
  try {
    const storage = createDesktopAutosaveStorage({ userDataPath: root });
    const projectPath = path.join(root, 'demo.vcut');
    await storage.writeProjectAtomic({ ...makeRecord(1, 'Saved project'), path: projectPath });
    const saved = JSON.parse(await fs.readFile(projectPath, 'utf8'));
    assert.equal(saved.name, 'Saved project');
    assert.equal(saved.id, 'desktop-adapter-test');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('desktop adapter rejects traversal-like project ids and mismatched project identity', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vanguard-invalid-'));
  try {
    const storage = createDesktopAutosaveStorage({ userDataPath: root });
    await assert.rejects(storage.writeRecoveryAtomic({ ...makeRecord(1), projectId: '../outside' }), /Invalid project id/);
    await assert.rejects(storage.writeRecoveryAtomic({ ...makeRecord(1), contents: JSON.stringify({ format: 'vanguard-cut', id: 'other' }) }), /identity or format mismatch/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
