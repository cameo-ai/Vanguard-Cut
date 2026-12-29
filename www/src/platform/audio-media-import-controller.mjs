import { calculateMediaSha256 } from "../core/media-integrity.mjs";
import { appendAudioMediaToProject, readBrowserAudioDuration } from "./timeline-media-import.mjs";

function createMediaId() {
  return "media-audio-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
}

function isAudioFile(file) {
  if (String(file?.type || "").toLowerCase().startsWith("audio/")) return true;
  return /\.(aac|aif|aiff|flac|m4a|mp3|oga|ogg|opus|wav|weba)$/i.test(String(file?.name || ""));
}

/** Register each selected audio source and append it as a sequential timeline clip. */
export async function importAudioFiles(files, {
  autosave = globalThis.vanguardAutosave,
  documentRef = globalThis.document,
  hashFile = calculateMediaSha256,
  readDuration = readBrowserAudioDuration,
  notify = message => {
    const toast = documentRef?.getElementById?.("toast");
    if (toast) { toast.textContent = message; toast.classList.add("show"); }
  },
} = {}) {
  if (!autosave?.getProjectSnapshot || !autosave?.setProjectSnapshot || !autosave?.mediaRegistry) {
    throw new Error("El sistema de proyectos todavía no está listo. Inténtalo de nuevo.");
  }
  const imported = [];
  const failed = [];
  for (const file of Array.from(files || [])) {
    let mediaId = null;
    try {
      if (!isAudioFile(file)) throw new TypeError("Selecciona un archivo de audio compatible.");
      const sha256 = await hashFile(file);
      mediaId = createMediaId();
      const registered = autosave.mediaRegistry.register(mediaId, file, {
        name: file.name,
        type: file.type || "audio/*",
        size: file.size,
        lastModified: file.lastModified,
        sha256,
      });
      const durationSeconds = await readDuration(registered.url, { documentRef });
      const result = appendAudioMediaToProject(autosave.getProjectSnapshot(), {
        id: mediaId,
        name: file.name,
        mimeType: file.type || "audio/*",
        size: file.size,
        lastModified: file.lastModified,
        sha256,
      }, durationSeconds);
      autosave.setProjectSnapshot(result.project);
      documentRef?.dispatchEvent?.(new CustomEvent("vanguard:project-loaded", { detail: { project: result.project } }));
      imported.push({ mediaId, clipId: result.clipId, durationFrames: result.durationFrames });
    } catch (error) {
      if (mediaId) {
        try { autosave.mediaRegistry.remove(mediaId, { force: true }); } catch { /* Keep the original import error. */ }
      }
      failed.push({ name: file?.name || "Audio", error });
    }
  }
  if (imported.length && failed.length === 0) notify(imported.length === 1 ? "Audio añadido a la línea de tiempo." : imported.length + " archivos de audio añadidos a la línea de tiempo.");
  else if (imported.length) notify(imported.length + " archivos añadidos; " + failed.length + " no se pudieron importar.");
  else if (failed.length) notify("No se pudo importar el audio: " + (failed[0].error?.message || "error desconocido"));
  return { imported, failed };
}

function waitForAutosave(documentRef, timeoutMs = 15000) {
  if (globalThis.vanguardAutosave) return Promise.resolve(globalThis.vanguardAutosave);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error("El sistema de guardado no respondió a tiempo.")); }, timeoutMs);
    const ready = () => {
      if (!globalThis.vanguardAutosave) return;
      cleanup();
      resolve(globalThis.vanguardAutosave);
    };
    const cleanup = () => {
      clearTimeout(timer);
      documentRef.removeEventListener("vanguard:autosave-ready", ready);
    };
    documentRef.addEventListener("vanguard:autosave-ready", ready);
    ready();
  });
}

if (typeof document !== "undefined") {
  const input = document.getElementById("audioMediaInput");
  const button = document.getElementById("addAudioMediaBtn");
  button?.addEventListener("click", () => input?.click());
  input?.addEventListener("change", async () => {
    const files = Array.from(input.files || []);
    if (!files.length) return;
    if (button) button.disabled = true;
    try {
      const autosave = await waitForAutosave(document);
      await importAudioFiles(files, { autosave, documentRef: document });
    } catch (error) {
      const toast = document.getElementById("toast");
      if (toast) { toast.textContent = error?.message || "No se pudo importar el audio."; toast.classList.add("show"); }
    } finally {
      input.value = "";
      if (button) button.disabled = false;
    }
  });
}
