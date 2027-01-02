// A .vcut file that carries everything: a header, the project data as JSON, then the files one after another.
const MAGIC = "VCUTPACK1\n";

export function buildPackage(data, files) {
  const list = files.map(({ blob, ...info }) => ({ ...info, type: blob.type || info.type || "", bytes: blob.size }));
  const json = new TextEncoder().encode(JSON.stringify({ ...data, files: list }));
  return new Blob([MAGIC, json.length + "\n", json, ...files.map(file => file.blob)], { type: "application/vnd.vanguard-cut" });
}

/** Returns null for a plain .vcut (JSON only). The files stay on disk: they are slices of the original. */
export async function readPackage(file) {
  if (await file.slice(0, MAGIC.length).text() !== MAGIC) return null;
  const start = await file.slice(MAGIC.length, MAGIC.length + 20).text();
  const length = Number(start.slice(0, start.indexOf("\n")));
  if (!Number.isSafeInteger(length) || length <= 0) throw new Error("El archivo del proyecto está dañado.");
  let offset = MAGIC.length + String(length).length + 1;
  const { files, ...data } = JSON.parse(await file.slice(offset, offset + length).text());
  offset += length;
  const parts = files.map(({ bytes, ...info }) => {
    const blob = file.slice(offset, offset + bytes, info.type);
    offset += bytes;
    return { ...info, blob };
  });
  if (offset !== file.size) throw new Error("El archivo del proyecto está incompleto.");
  return { data, files: parts };
}
