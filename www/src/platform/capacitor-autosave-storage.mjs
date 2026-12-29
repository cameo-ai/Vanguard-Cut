const DEFAULT_ROOT = 'VanguardCut';

function assertProjectId(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new TypeError('Invalid project id.');
}
function assertRecord(record) {
  if (!record || !Number.isSafeInteger(record.revision) || record.revision < 0 || typeof record.contents !== 'string') throw new TypeError('Invalid autosave record.');
  const project = JSON.parse(record.contents);
  assertProjectId(record.projectId);
  if (project.id !== record.projectId) throw new Error('Project identity mismatch.');
}
function isMissingFileError(error) {
  const details = [
    error?.message,
    error?.code,
    error?.errorMessage,
    error?.cause?.message,
    error,
  ].filter(value => value !== undefined && value !== null).join(' ');
  return /does not exist|not found|ENOENT|OS-PLUG-FILE-0008/i.test(details);
}

function safeRelativePath(value) {
  if (typeof value !== 'string' || !value || value.startsWith('/') || value.includes('\\') ||
      value.split('/').some(part => !/^[a-zA-Z0-9._-]+$/.test(part) || part === '.' || part === '..')) throw new TypeError('Android project path must be a safe relative path.');
  if (!value.toLowerCase().endsWith('.vcut')) throw new TypeError('Project files must use .vcut.');
  return value;
}

/** Capacitor Filesystem adapter. Directory.Data keeps recovery data private to the app.
 * Project paths are app-relative, for example projects/demo.vcut.
 */
export function createCapacitorAutosaveStorage({ filesystem, directory = filesystem?.Directory?.Data || 'DATA', root = DEFAULT_ROOT, keepGenerations = 5 } = {}) {
  if (!filesystem || !['writeFile', 'readFile', 'rename', 'readdir', 'deleteFile'].every(method => typeof filesystem[method] === 'function')) {
    throw new TypeError('A compatible Capacitor Filesystem plugin is required.');
  }
  if (!Number.isSafeInteger(keepGenerations) || keepGenerations < 1) throw new RangeError('keepGenerations must be a positive integer.');
  const base = root.replace(/^\/+|\/+$/g, '');
  if (!base || base.split('/').some(part => part === '.' || part === '..')) throw new TypeError('Invalid storage root.');
  const options = relative => ({ path: base + '/' + relative, directory });
  // Without an encoding the native plugin returns base64, which never matches the written text.
  const readText = fileOptions => filesystem.readFile({ ...fileOptions, encoding: 'utf8' });
  const writeLocks = new Map();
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



  async function fileExists(fileOptions) {
    try {
      await readText(fileOptions);
      return true;
    } catch (error) {
      if (isMissingFileError(error)) return false;
      throw error;
    }
  }

  function isValidStoredContents(relativePath, contents) {
    try {
      const document = JSON.parse(contents);
      if (relativePath.startsWith('projects/')) {
        assertProjectId(document.id);
        return document.format === 'vanguard-cut' && document.schemaVersion === 1;
      }
      if (relativePath.startsWith('recovery/')) {
        if (document.schemaVersion !== 1 || !Number.isSafeInteger(document.revision) || document.revision < 0) return false;
        assertRecord(document);
        return true;
      }
    } catch { /* A partial or incompatible file must not displace a valid backup. */ }
    return false;
  }

  async function restorePrevious(relativePath) {
    const target = options(relativePath);
    const previous = options(relativePath + '.previous');
    const [targetExists, previousExists] = await Promise.all([fileExists(target), fileExists(previous)]);
    if (!previousExists) return;
    const previousData = await readText(previous);
    const previousValid = isValidStoredContents(relativePath, previousData.data);
    if (!targetExists) {
      if (previousValid) {
        await filesystem.rename({ from: previous.path, to: target.path, directory, toDirectory: directory });
      }
      return;
    }
    const targetData = await readText(target);
    if (isValidStoredContents(relativePath, targetData.data)) {
      await filesystem.deleteFile(previous);
    } else if (previousValid) {
      await filesystem.deleteFile(target);
      await filesystem.rename({ from: previous.path, to: target.path, directory, toDirectory: directory });
    }
  }

  async function writeVerifiedAtomic(relativePath, contents) {
    const target = options(relativePath);
    const previous = options(relativePath + '.previous');
    const previousWrite = writeLocks.get(target.path) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    writeLocks.set(target.path, current);
    await previousWrite;
    try {
      // Capacitor's native rename removes an existing destination before moving.
      // Keep a recoverable sibling so an interrupted replacement never loses the last valid file.
      await restorePrevious(relativePath);
      const temporary = options(relativePath + '.tmp-' + Date.now() + '-' + Math.random().toString(36).slice(2));
      await filesystem.writeFile({ ...temporary, data: contents, encoding: 'utf8', recursive: true });
      let hadTarget = false;
      try {
        const staged = await readText(temporary);
        if (staged.data !== contents) throw new Error('Autosave staging verification failed.');
        hadTarget = await fileExists(target);
        if (hadTarget) {
          await filesystem.rename({ from: target.path, to: previous.path, directory, toDirectory: directory });
        }
        await filesystem.rename({ from: temporary.path, to: target.path, directory, toDirectory: directory });
        const published = await readText(target);
        if (published.data !== contents) throw new Error('Autosave publish verification failed.');
        if (hadTarget) await filesystem.deleteFile(previous);
      } catch (error) {
        await filesystem.deleteFile(temporary).catch(() => {});
        if (hadTarget && await fileExists(previous)) {
          if (await fileExists(target)) await filesystem.deleteFile(target).catch(() => {});
          await filesystem.rename({ from: previous.path, to: target.path, directory, toDirectory: directory });
        }
        throw error;
      }
    } finally {
      release();
      if (writeLocks.get(target.path) === current) writeLocks.delete(target.path);
    }
  }

  async function writeRecoveryAtomic(record) {
    assertRecord(record);
    return withRecoveryLock(record.projectId, async () => {
    const folder = 'recovery/' + record.projectId;
    // Session revisions restart at every launch, while stored generations must keep increasing.
    let existing = [];
    try { existing = (await filesystem.readdir(options(folder))).files || []; }
    catch (error) { if (!isMissingFileError(error)) throw error; }
    const highest = Math.max(0, ...existing.map(file => file.name).filter(name => /^\d{16}\.json$/.test(name)).map(name => Number(name.slice(0, 16))));
    const generation = Math.max(record.revision, highest + 1);
    const filename = String(generation).padStart(16, '0') + '.json';
    const envelope = JSON.stringify({ schemaVersion: 1, projectId: record.projectId, revision: generation, savedAt: record.savedAt, contents: record.contents });
    await writeVerifiedAtomic(folder + '/' + filename, envelope);
    const listing = await filesystem.readdir(options(folder));
    const generations = (listing.files || []).map(file => file.name).filter(name => /^\d{16}\.json$/.test(name)).sort().reverse();
    await Promise.all(generations.slice(keepGenerations).map(name => filesystem.deleteFile(options(folder + '/' + name)).catch(() => {})));
    return { revision: record.revision };
    });
  }

  async function writeProjectAtomic(record) {
    assertRecord(record);
    const relativePath = safeRelativePath(record.path);
    await writeVerifiedAtomic('projects/' + relativePath.replace(/^projects\//, ''), record.contents);
    return { revision: record.revision, path: relativePath };
  }

  async function listProjects() {
    const projects = [];
    const maxDepth = 8;
    const maxEntries = 10000;
    let visitedEntries = 0;

    async function visit(folder, depth) {
      if (depth > maxDepth || visitedEntries >= maxEntries) return;
      let listing;
      try { listing = await filesystem.readdir(options(folder)); }
      catch (error) {
        if (isMissingFileError(error)) return;
        throw error;
      }
      for (const entry of listing.files || []) {
        if (typeof entry?.name === 'string' && entry.name.endsWith('.vcut.previous')) {
          await restorePrevious(folder + '/' + entry.name.slice(0, -'.previous'.length));
        }
      }
      try { listing = await filesystem.readdir(options(folder)); }
      catch (error) {
        if (isMissingFileError(error)) return;
        throw error;
      }
      for (const entry of listing.files || []) {
        if (visitedEntries >= maxEntries) break;
        if (!entry || typeof entry.name !== 'string' || !entry.name ||
            entry.name === '.' || entry.name === '..' || entry.name.includes('/') ||
            entry.name.includes('\\')) continue;
        visitedEntries++;
        const entryPath = folder + '/' + entry.name;
        if (entry.type === 'directory') {
          if (depth < maxDepth) await visit(entryPath, depth + 1);
          continue;
        }
        if (entry.type && entry.type !== 'file') continue;
        if (!entry.name.toLowerCase().endsWith('.vcut')) continue;
        try {
          const result = await readText(options(entryPath));
          const project = JSON.parse(result.data);
          assertProjectId(project.id);
          if (project.format !== 'vanguard-cut' || project.schemaVersion !== 1) continue;
          projects.push({
            name: typeof project.name === 'string' && project.name ? project.name : entry.name,
            path: entryPath,
            projectId: project.id,
            updatedAt: project.updatedAt || null,
            createdAt: project.createdAt || null,
          });
        } catch { /* Ignore corrupt, partial or incompatible project files. */ }
      }
    }

    await visit('projects', 0);
    return projects.sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  }

  async function readProject(relativePath) {
    const safePath = safeRelativePath(relativePath);
    const projectName = safePath.startsWith('projects/') ? safePath.slice('projects/'.length) : safePath;
    await restorePrevious('projects/' + projectName);
    const result = await readText(options('projects/' + projectName));
    const project = JSON.parse(result.data);
    assertProjectId(project.id);
    if (project.format !== 'vanguard-cut' || project.schemaVersion !== 1) throw new Error('Unsupported project document.');
    return { path: safePath, contents: result.data };
  }

  async function listRecoverySnapshots(projectId) {
    assertProjectId(projectId);
    const folder = 'recovery/' + projectId;
    let listing;
    try { listing = await filesystem.readdir(options(folder)); }
    catch (error) { if (isMissingFileError(error)) return []; throw error; }
    const records = [];
    for (const file of listing.files || []) {
      if (!/^\d{16}\.json$/.test(file.name)) continue;
      try {
        const result = await readText(options(folder + '/' + file.name));
        const record = JSON.parse(result.data);
        if (record.schemaVersion !== 1 || record.projectId !== projectId || !Number.isSafeInteger(record.revision)) continue;
        assertRecord(record);
        records.push(record);
      } catch { /* Ignore corrupt or incomplete generations. */ }
    }
    return records.sort((a, b) => b.revision - a.revision);
  }
  return Object.freeze({ writeRecoveryAtomic, writeProjectAtomic, listRecoverySnapshots, listProjects, readProject });
}