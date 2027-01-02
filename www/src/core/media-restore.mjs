// Puts the stored video and audio files back into the media registry of an opened project.
// A store is { get(mediaId): promise of {blob, name, type, ...} | undefined }.
export async function restoreProjectMedia({ project, registry, register, store, isCurrent = () => true }) {
  const restored = [], missing = [];
  for (const media of project?.media || []) {
    if (media.source?.kind === "android-content-uri" || registry.resolve(media.id)) continue;
    const record = await store.get(media.id).catch(() => undefined);
    if (!isCurrent()) break;
    if (registry.resolve(media.id)) continue; // The user linked it in the meantime.
    // A file with another fingerprint is not the one this project was made with.
    if (!record?.blob || (media.source?.sha256 && record.sha256 && record.sha256 !== media.source.sha256)) {
      missing.push(media);
      continue;
    }
    register(media.id, record.blob, { name: record.name, type: record.type, size: record.size, lastModified: record.lastModified, sha256: record.sha256 });
    restored.push({ media, record });
  }
  return { restored, missing };
}
