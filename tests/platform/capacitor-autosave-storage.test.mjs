import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapacitorAutosaveStorage } from '../../www/src/platform/capacitor-autosave-storage.mjs';

function createMemoryFilesystem() {
  const files = new Map();
  const directories = new Set();
  let failRenameTo = null;
  let missingReadError = null;
  const key = options => options.path;
  return {
    Directory: { Data: 'DATA' },
    async writeFile({ path, data, recursive }) {
      const parent = path.slice(0, path.lastIndexOf('/'));
      if (recursive) directories.add(parent);
      files.set(path, data);
    },
    async readFile(options) {
      if (!files.has(key(options))) {
        if (missingReadError) throw missingReadError;
        throw new Error('File does not exist');
      }
      return { data: files.get(key(options)) };
    },
    async rename({ from, to }) {
      if (!files.has(from)) throw new Error('Source does not exist');
      if (to === failRenameTo) {
        failRenameTo = null;
        throw new Error('Simulated interrupted publish');
      }
      // Capacitor's Android implementation deletes an existing destination before rename.
      files.delete(to);
      files.set(to, files.get(from));
      files.delete(from);
    },
    failNextRenameTo(path) { failRenameTo = path; },
    setMissingReadError(error) { missingReadError = error; },
    async readdir({ path }) {
      if (!directories.has(path) && ![...files.keys()].some(file => file.startsWith(path + '/'))) {
        throw new Error('Directory does not exist');
      }
      const prefix = path + '/';
      const entries = new Map();
      for (const file of files.keys()) {
        if (!file.startsWith(prefix)) continue;
        const rest = file.slice(prefix.length);
        const name = rest.split('/')[0];
        entries.set(name, { name, type: rest.includes('/') ? 'directory' : 'file' });
      }
      return { files: [...entries.values()] };
    },
    async deleteFile({ path }) {
      if (!files.delete(path)) throw new Error('File does not exist');
    },
    files,
  };
}

function project(id, name) {
  return JSON.stringify({
    format: 'vanguard-cut',
    schemaVersion: 1,
    id,
    name,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    settings: { width: 1080, height: 1920, frameRate: { numerator: 30, denominator: 1 } },
    media: [],
    sequences: [],
  });
}

test('Android adapter atomically replaces an existing project on subsequent autosaves', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const path = 'projects/demo.vcut';
  await storage.writeProjectAtomic({ projectId: 'android-project', revision: 1, path, contents: project('android-project', 'First') });
  await storage.writeProjectAtomic({ projectId: 'android-project', revision: 2, path, contents: project('android-project', 'Second') });

  const saved = await storage.readProject(path);
  assert.equal(JSON.parse(saved.contents).name, 'Second');
  assert.equal(saved.path, path);
  assert.equal(filesystem.files.size, 1);
});

test('Android adapter lists saved projects and returns their latest contents', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  await storage.writeProjectAtomic({
    projectId: 'listed-project',
    revision: 1,
    path: 'projects/listed.vcut',
    contents: project('listed-project', 'Listed project'),
  });

  const projects = await storage.listProjects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].name, 'Listed project');
  assert.equal(projects[0].path, 'projects/listed.vcut');
});

test('Android adapter rejects unsafe project paths before writing', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  await assert.rejects(storage.writeProjectAtomic({
    projectId: 'safe-project',
    revision: 1,
    path: 'projects/../outside.vcut',
    contents: project('safe-project', 'Unsafe'),
  }), /safe relative path/);
  assert.equal(filesystem.files.size, 0);
});

test('Android adapter restores the previous project when publishing a replacement fails', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const path = 'projects/critical.vcut';
  const first = project('recovery-safe-project', 'Last valid version');
  await storage.writeProjectAtomic({ projectId: 'recovery-safe-project', revision: 1, path, contents: first });

  filesystem.failNextRenameTo('VanguardCut/projects/critical.vcut');
  await assert.rejects(storage.writeProjectAtomic({
    projectId: 'recovery-safe-project',
    revision: 2,
    path,
    contents: project('recovery-safe-project', 'Interrupted version'),
  }), /Simulated interrupted publish/);

  const saved = await storage.readProject(path);
  assert.equal(saved.contents, first);
  assert.equal(filesystem.files.has('VanguardCut/projects/critical.vcut.previous'), false);
});

test('Android project listing recovers a backup left by an interrupted app shutdown', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const path = 'projects/restart.vcut';
  const contents = project('restart-project', 'Recovered after restart');
  await storage.writeProjectAtomic({ projectId: 'restart-project', revision: 1, path, contents });

  await filesystem.rename({
    from: 'VanguardCut/projects/restart.vcut',
    to: 'VanguardCut/projects/restart.vcut.previous',
    directory: 'DATA',
    toDirectory: 'DATA',
  });

  const projects = await storage.listProjects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].name, 'Recovered after restart');
  assert.equal(filesystem.files.has('VanguardCut/projects/restart.vcut.previous'), false);
  assert.equal((await storage.readProject(path)).contents, contents);
});

test('Android adapter recognizes Capacitor missing-file codes even with a generic message', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const path = 'projects/coded-missing.vcut';
  const contents = project('coded-missing-project', 'Recovered from coded backup');
  await storage.writeProjectAtomic({ projectId: 'coded-missing-project', revision: 1, path, contents });

  await filesystem.rename({
    from: 'VanguardCut/projects/coded-missing.vcut',
    to: 'VanguardCut/projects/coded-missing.vcut.previous',
    directory: 'DATA',
    toDirectory: 'DATA',
  });
  filesystem.setMissingReadError({ message: 'Filesystem operation failed', code: 'OS-PLUG-FILE-0008' });

  const saved = await storage.readProject(path);
  assert.equal(saved.contents, contents);
  assert.equal(filesystem.files.has('VanguardCut/projects/coded-missing.vcut.previous'), false);
});

test('Android project listing prefers a valid backup over an existing corrupt target', async () => {
  const filesystem = createMemoryFilesystem();
  const storage = createCapacitorAutosaveStorage({ filesystem });
  const path = 'projects/corrupt-target.vcut';
  const contents = project('corrupt-target-project', 'Valid backup survives');
  await storage.writeProjectAtomic({ projectId: 'corrupt-target-project', revision: 1, path, contents });

  await filesystem.rename({
    from: 'VanguardCut/projects/corrupt-target.vcut',
    to: 'VanguardCut/projects/corrupt-target.vcut.previous',
    directory: 'DATA',
    toDirectory: 'DATA',
  });
  await filesystem.writeFile({
    path: 'VanguardCut/projects/corrupt-target.vcut',
    data: '{"format":"vanguard-cut","schemaVersion":1,"id":',
    recursive: true,
  });

  const projects = await storage.listProjects();
  assert.equal(projects.length, 1);
  assert.equal(projects[0].name, 'Valid backup survives');
  assert.equal((await storage.readProject(path)).contents, contents);
  assert.equal(filesystem.files.has('VanguardCut/projects/corrupt-target.vcut.previous'), false);
});
