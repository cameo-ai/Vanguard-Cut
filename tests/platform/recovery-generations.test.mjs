import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCapacitorAutosaveStorage } from '../../www/src/platform/capacitor-autosave-storage.mjs';

const { createDesktopAutosaveStorage } = createRequire(import.meta.url)('../../electron/autosave-storage.cjs');

const record = (revision, name) => ({
  projectId: 'p1', revision, savedAt: new Date().toISOString(),
  contents: JSON.stringify({ format: 'vanguard-cut', id: 'p1', name }),
});

function memoryFilesystem() {
  const files = new Map();
  const missing = () => new Error('File does not exist');
  return {
    async writeFile({ path: p, data }) { files.set(p, data); },
    async readFile({ path: p }) { if (!files.has(p)) throw missing(); return { data: files.get(p) }; },
    async rename({ from, to }) { files.set(to, files.get(from)); files.delete(from); },
    async deleteFile({ path: p }) { files.delete(p); },
    async readdir({ path: p }) {
      const names = [...files.keys()].filter(k => k.startsWith(p + '/')).map(k => ({ name: k.slice(p.length + 1), type: 'file' }));
      if (!names.length) throw missing();
      return { files: names };
    },
  };
}

// The autosave coordinator restarts its revision counter at every app launch.
async function assertSurvivesRestart(createStorage) {
  const first = createStorage();
  for (let revision = 1; revision <= 7; revision++) await first.writeRecoveryAtomic(record(revision, 'old-' + revision));
  const second = createStorage();
  await second.writeRecoveryAtomic(record(1, 'new-1'));
  await second.writeRecoveryAtomic(record(2, 'new-2'));
  const snapshots = await second.listRecoverySnapshots('p1');
  assert.deepEqual(snapshots.map(s => JSON.parse(s.contents).name), ['new-2', 'new-1', 'old-7', 'old-6', 'old-5']);
}

async function assertConcurrentWrites(createStorage) {
  const storage = createStorage();
  await Promise.all(Array.from({ length: 8 }, (_, index) =>
    storage.writeRecoveryAtomic(record(index + 1, 'concurrent-' + (index + 1)))));
  const snapshots = await storage.listRecoverySnapshots('p1');
  assert.deepEqual(
    snapshots.map(snapshot => JSON.parse(snapshot.contents).name),
    ['concurrent-8', 'concurrent-7', 'concurrent-6', 'concurrent-5', 'concurrent-4'],
  );
}

test('desktop keeps the newest recovery generations after an app restart', async t => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vcut-'));
  t.after(() => fs.rm(userDataPath, { recursive: true, force: true }));
  await assertSurvivesRestart(() => createDesktopAutosaveStorage({ userDataPath }));
});

test('Android keeps the newest recovery generations after an app restart', async () => {
  const filesystem = memoryFilesystem();
  await assertSurvivesRestart(() => createCapacitorAutosaveStorage({ filesystem }));
});

test('desktop serializes concurrent recovery writes before pruning generations', async t => {
  const userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'vcut-concurrent-'));
  t.after(() => fs.rm(userDataPath, { recursive: true, force: true }));
  await assertConcurrentWrites(() => createDesktopAutosaveStorage({ userDataPath }));
});

test('Android serializes concurrent recovery writes before pruning generations', async () => {
  const filesystem = memoryFilesystem();
  await assertConcurrentWrites(() => createCapacitorAutosaveStorage({ filesystem }));
});
