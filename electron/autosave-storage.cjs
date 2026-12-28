const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const PROJECT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const PROJECT_EXTENSION = '.vcut';

function validateRecord(record) {
  if (!record || typeof record !== 'object') throw new TypeError('Autosave record is required.');
  if (typeof record.projectId !== 'string' || !PROJECT_ID_PATTERN.test(record.projectId)) throw new TypeError('Invalid project id.');
  if (!Number.isSafeInteger(record.revision) || record.revision < 0) throw new TypeError('Invalid project revision.');
  if (typeof record.contents !== 'string') throw new TypeError('Project contents must be a string.');
  const project = JSON.parse(record.contents);
  if (!project || project.id !== record.projectId || project.format !== 'vanguard-cut') throw new Error('Project identity or format mismatch.');
}

async function atomicWrite(targetPath, contents) {
  const directory = path.dirname(targetPath);
  await fs.mkdir(directory, { recursive: true });
  const temporaryPath = path.join(directory, '.' + path.basename(targetPath) + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp');
  let handle;
  try {
    handle = await fs.open(temporaryPath, 'wx', 0o600);
    await handle.writeFile(contents, 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temporaryPath, targetPath);
    try {
      const directoryHandle = await fs.open(directory, 'r');
      try { await directoryHandle.sync(); } finally { await directoryHandle.close(); }
    } catch {
      // Directory fsync is not supported on every Windows filesystem.
    }
  } catch (error) {
    if (handle) await handle.close().catch(() => {});
    await fs.unlink(temporaryPath).catch(() => {});
    throw error;
  }
}

function createDesktopAutosaveStorage({ userDataPath, keepGenerations = 5 } = {}) {
  if (typeof userDataPath !== 'string' || !path.isAbsolute(userDataPath)) throw new TypeError('An absolute Electron userDataPath is required.');
  if (!Number.isSafeInteger(keepGenerations) || keepGenerations < 1) throw new RangeError('keepGenerations must be a positive integer.');
  const recoveryRoot = path.join(userDataPath, 'VanguardCut', 'recovery');
  const recoveryLocks = new Map();

  async function withRecoveryLock(projectId, operation) {
    const previous = recoveryLocks.get(projectId) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    recoveryLocks.set(projectId, current);
    await previous;
    try { return await operation(); }
    finally {
      release();
      if (recoveryLocks.get(projectId) === current) recoveryLocks.delete(projectId);
    }
  }

  async function writeRecoveryAtomic(record) {
    validateRecord(record);
    return withRecoveryLock(record.projectId, async () => {
    const projectDirectory = path.join(recoveryRoot, record.projectId);
    // Session revisions restart at every launch, while stored generations must keep increasing.
    let existing = [];
    try { existing = await fs.readdir(projectDirectory); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const highest = Math.max(0, ...existing.filter(name => /^\d{16}\.json$/.test(name)).map(name => Number(name.slice(0, 16))));
    const generation = Math.max(record.revision, highest + 1);
    const filename = String(generation).padStart(16, '0') + '.json';
    const envelope = JSON.stringify({ schemaVersion: 1, projectId: record.projectId, revision: generation, savedAt: record.savedAt, contents: record.contents });
    await atomicWrite(path.join(projectDirectory, filename), envelope);
    const entries = await fs.readdir(projectDirectory, { withFileTypes: true });
    const generations = entries.filter(entry => entry.isFile() && /^\d{16}\.json$/.test(entry.name)).map(entry => entry.name).sort().reverse();
    await Promise.all(generations.slice(keepGenerations).map(name => fs.unlink(path.join(projectDirectory, name)).catch(() => {})));
    return { revision: record.revision };
    });
  }

  async function writeProjectAtomic(record) {
    validateRecord(record);
    if (typeof record.path !== 'string' || !path.isAbsolute(record.path) || path.extname(record.path).toLowerCase() !== PROJECT_EXTENSION) {
      throw new TypeError('Project path must be an absolute .vcut path.');
    }
    await atomicWrite(record.path, record.contents);
    return { revision: record.revision, path: record.path };
  }

  async function listRecoverySnapshots(projectId) {
    if (typeof projectId !== 'string' || !PROJECT_ID_PATTERN.test(projectId)) throw new TypeError('Invalid project id.');
    const directory = path.join(recoveryRoot, projectId);
    let entries;
    try { entries = await fs.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    const snapshots = [];
    for (const entry of entries) {
      if (!entry.isFile() || !/^\d{16}\.json$/.test(entry.name)) continue;
      try {
        const envelope = JSON.parse(await fs.readFile(path.join(directory, entry.name), 'utf8'));
        if (envelope.schemaVersion !== 1 || envelope.projectId !== projectId || !Number.isSafeInteger(envelope.revision) || envelope.revision < 0) continue;
        validateRecord(envelope);
        snapshots.push(envelope);
      } catch {
        // Ignore corrupt or incomplete recovery generations.
      }
    }
    return snapshots.sort((a, b) => b.revision - a.revision);
  }

  return Object.freeze({ writeRecoveryAtomic, writeProjectAtomic, listRecoverySnapshots });
}

module.exports = { createDesktopAutosaveStorage };
