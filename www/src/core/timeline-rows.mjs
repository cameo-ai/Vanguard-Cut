/** One visible row per file: split parts of a file share a row, different files never do. */
export function timelineRows(tracks) {
  const counts = { video: 0, audio: 0 };
  return tracks.flatMap(track => {
    if (!(track.type in counts)) return [{ track, clips: track.clips, name: track.name, first: true }];
    const files = new Map();
    for (const clip of [...track.clips].sort((a, b) => a.timelineStartFrame - b.timelineStartFrame)) {
      const key = clip.mediaId ?? clip.id;
      if (!files.has(key)) files.set(key, []);
      files.get(key).push(clip);
    }
    const groups = files.size ? [...files.values()] : [[]];
    return groups.map((clips, index) => ({
      track, clips, first: index === 0, name: (track.type === "video" ? "V" : "A") + (counts[track.type] += 1),
    }));
  });
}
