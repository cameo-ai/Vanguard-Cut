import test from 'node:test';
import assert from 'node:assert/strict';
import { createCapacitorAutosaveStorage } from '../../www/src/platform/capacitor-autosave-storage.mjs';

// Like the native plugin: readFile returns base64 unless an encoding is requested.
function nativeLikeFilesystem() {
  const files = new Map();
  const missing = () => new Error('File does not exist');
  return {
    async writeFile({ path, data }) { files.set(path, data); },
    async readFile({ path, encoding }) {
      if (!files.has(path)) throw missing();
      return { data: encoding ? files.get(path) : Buffer.from(files.get(path), 'utf8').toString('base64') };
    },
    async rename({ from, to }) { files.set(to, files.get(from)); files.delete(from); },
    async deleteFile({ path }) { files.delete(path); },
    async readdir({ path }) {
      const names = [...files.keys()].filter(key => key.startsWith(path + '/')).map(key => key.slice(path.length + 1));
      if (!names.length) throw missing();
      return { files: names.map(name => ({ name, type: 'file' })) };
    },
  };
}

test('Android saves and reads back text projects and recovery copies', async () => {
  const storage = createCapacitorAutosaveStorage({ filesystem: nativeLikeFilesystem() });
  const contents = JSON.stringify({ format: 'vanguard-cut', schemaVersion: 1, id: 'p1', name: 'Canción' });
  const record = { projectId: 'p1', revision: 1, savedAt: new Date().toISOString(), contents };
  await storage.writeRecoveryAtomic(record);
  await storage.writeProjectAtomic({ ...record, path: 'projects/demo.vcut' });
  await storage.writeProjectAtomic({ ...record, path: 'projects/demo.vcut' });
  assert.equal((await storage.listRecoverySnapshots('p1'))[0].contents, contents);
  assert.equal((await storage.listProjects())[0].name, 'Canción');
  assert.equal((await storage.readProject('projects/demo.vcut')).contents, contents);
});
