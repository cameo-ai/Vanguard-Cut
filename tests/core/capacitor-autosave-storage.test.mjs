import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapacitorAutosaveStorage } from '../../www/src/platform/capacitor-autosave-storage.mjs';

function mockFilesystem() {
  const files = new Map();
  return {
    files, Directory: { Data: 'DATA' },
    async writeFile({ path, data }) { files.set(path, data); },
    async readFile({ path }) { if (!files.has(path)) throw new Error('File does not exist'); return { data: files.get(path) }; },
    async rename({ from, to }) { if (!files.has(from)) throw new Error('Source does not exist'); files.set(to, files.get(from)); files.delete(from); },
    async readdir({ path }) {
      const prefix = path + '/';
      const entries = new Map();
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const remainder = key.slice(prefix.length);
        const separator = remainder.indexOf('/');
        const name = separator < 0 ? remainder : remainder.slice(0, separator);
        if (name) entries.set(name, separator < 0 ? 'file' : 'directory');
      }
      return { files: [...entries].map(([name, type]) => ({ name, type })) };
    },
    async deleteFile({ path }) { files.delete(path); },
  };
}

test('Capacitor adapter writes verified recovery snapshots and retains newest generations', async () => {
  const filesystem = mockFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem, keepGenerations: 2 });
  for (let revision = 1; revision <= 3; revision++) {
    await storage.writeRecoveryAtomic({ projectId: 'project_1', revision, contents: JSON.stringify({ id: 'project_1', revision }), savedAt: '2026-12-28T00:00:00.000Z' });
  }
  const records = await storage.listRecoverySnapshots('project_1');
  assert.deepEqual(records.map(record => record.revision), [3, 2]);
});

test('Capacitor adapter rejects traversal and invalid project identity', async () => {
  const storage = createCapacitorAutosaveStorage({ filesystem: mockFilesystem() });
  await assert.rejects(storage.writeProjectAtomic({ projectId: 'project_1', revision: 1, path: '../outside.vcut', contents: JSON.stringify({ id: 'project_1' }) }), /safe relative path/);
  await assert.rejects(storage.writeRecoveryAtomic({ projectId: '../escape', revision: 1, contents: '{}' }), /Invalid project id/);
});

test('Capacitor adapter does not publish a snapshot when read-back verification fails', async () => {
  const filesystem = mockFilesystem();
  const originalRead = filesystem.readFile;
  filesystem.readFile = async options => ({ data: (await originalRead(options)).data + 'corrupt' });
  const storage = createCapacitorAutosaveStorage({ filesystem });
  await assert.rejects(storage.writeRecoveryAtomic({ projectId: 'project_1', revision: 1, contents: JSON.stringify({ id: 'project_1' }) }), /verification failed/);
  assert.equal([...filesystem.files.keys()].some(key => key.endsWith('.json')), false);
});

test('Capacitor adapter lists and reads valid recent projects while ignoring corrupt files', async () => {
  const filesystem = mockFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const project = {
    format: 'vanguard-cut', schemaVersion: 1, id: 'project_recent',
    name: 'Proyecto reciente', createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
  };
  await storage.writeProjectAtomic({
    projectId: project.id, revision: 1, path: 'projects/recent.vcut',
    contents: JSON.stringify(project),
  });
  filesystem.files.set('VanguardCut/projects/corrupt.vcut', '{broken');
  filesystem.files.set('VanguardCut/projects/future.vcut', JSON.stringify({ ...project, id: 'project_future', schemaVersion: 2 }));
  const recent = await storage.listProjects();
  assert.equal(recent.length, 1);
  assert.equal(recent[0].name, 'Proyecto reciente');
  assert.equal(recent[0].path, 'projects/recent.vcut');
  const opened = await storage.readProject(recent[0].path);
  assert.equal(JSON.parse(opened.contents).id, project.id);
  await assert.rejects(storage.readProject('../outside.vcut'), /safe relative path/);
  await assert.rejects(storage.readProject('C:/outside.vcut'), /safe relative path/);
});

test('Capacitor adapter lists projects saved in nested folders', async () => {
  const filesystem = mockFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const project = {
    format: 'vanguard-cut', schemaVersion: 1, id: 'project_nested',
    name: 'Proyecto en carpeta', createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-28T00:00:00.000Z',
  };
  await storage.writeProjectAtomic({
    projectId: project.id, revision: 1, path: 'projects/clientes/demo.vcut',
    contents: JSON.stringify(project),
  });
  const listed = await storage.listProjects();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].path, 'projects/clientes/demo.vcut');
  const opened = await storage.readProject(listed[0].path);
  assert.equal(JSON.parse(opened.contents).id, project.id);
});

test('Capacitor adapter serializes concurrent writes to the same project path', async () => {
  const filesystem = mockFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const first = {
    format: 'vanguard-cut', schemaVersion: 1, id: 'project_concurrent', name: 'Primera',
  };
  const second = { ...first, name: 'Segunda' };
  await Promise.all([
    storage.writeProjectAtomic({
      projectId: first.id, revision: 1, path: 'projects/concurrent.vcut',
      contents: JSON.stringify(first),
    }),
    storage.writeProjectAtomic({
      projectId: second.id, revision: 2, path: 'projects/concurrent.vcut',
      contents: JSON.stringify(second),
    }),
  ]);
  const opened = await storage.readProject('projects/concurrent.vcut');
  assert.equal(JSON.parse(opened.contents).name, 'Segunda');
});

test('Capacitor adapter reports a publish whose final destination fails verification', async () => {
  const filesystem = mockFilesystem();
  const originalRename = filesystem.rename;
  filesystem.rename = async options => {
    await originalRename(options);
    filesystem.files.set(options.to, 'corrupt-after-rename');
  };
  const storage = createCapacitorAutosaveStorage({ filesystem });
  await assert.rejects(storage.writeRecoveryAtomic({
    projectId: 'project_publish', revision: 1,
    contents: JSON.stringify({ id: 'project_publish' }),
  }), /publish verification failed/);
});
