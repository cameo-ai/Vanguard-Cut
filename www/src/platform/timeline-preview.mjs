import { TimelinePlaybackController } from "../core/timeline-playback-controller.mjs";
import { createBrowserFrameDecoder } from "./browser-frame-decoder.mjs";
import { renderBrowserTimelinePlanToCanvas } from "./browser-timeline-renderer.mjs";
import { calculateMediaSha256 } from "../core/media-integrity.mjs";
import { appendVideoMediaToProject, readBrowserVideoDuration } from "./timeline-media-import.mjs";
import { importAudioFiles } from "./audio-media-import-controller.mjs";
import { createBrowserAudioMixer } from "./browser-audio-mixer.mjs";
import { withVideoAudio } from "../core/video-audio.mjs";
import { canReuseTimelinePreviewEngine, canStartContinuousPreview, getContinuousPreviewBlockReason, hasTimelinePreviewContent, hasAndroidContentUriAudioSources } from "../core/timeline-preview-policy.mjs";
import { createAndroidMediaEngine } from "./android-media-engine.mjs";
import { createAndroidFrameDecoder } from "./android-frame-decoder.mjs";
import { appendAndroidVideoMediaToProject, appendAndroidAudioMediaToProject } from "./timeline-media-import.mjs";

const $ = id => document.getElementById(id);
const androidMediaEngine = createAndroidMediaEngine();
let pipImportTrackId = null;
const frame = $("videoFrame");
const legacyVideo = $("video");
const canvas = document.createElement("canvas");
canvas.className = "vcut-multipista-canvas";
canvas.setAttribute("aria-label", "Vista previa multipista");
canvas.hidden = true;
frame?.insertBefore(canvas, $("emptyState") || null);

let controller = null;
let decoder = null;
let audioMixer = null;
let projectId = null;
let latestPlan = null;
let rendering = false;
let renderVersion = 0;
let activeAbort = null;
let active = false;
let failed = false;
let androidFrameOnlyPlayback = false;
let androidNativeAudioPlaybackPending = false;

function setActive(value) {
  active = value;
  frame?.classList.toggle("vcut-multipista-active", value);
  canvas.hidden = !value;
  if (legacyVideo) legacyVideo.hidden = value;
  if (value) $("emptyState")?.classList.add("hidden");
}

function dimensions() {
  const rect = frame.getBoundingClientRect();
  const width = Math.max(1, Math.round(rect.width * (globalThis.devicePixelRatio || 1)));
  const height = Math.max(1, Math.round(rect.height * (globalThis.devicePixelRatio || 1)));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  return { width, height };
}

function formatTime(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  return String(Math.floor(value / 60)).padStart(2, "0") + ":" + (value % 60).toFixed(1).padStart(4, "0");
}

function updateTransport(plan) {
  const seconds = plan.timeSeconds || 0;
  const duration = controller?.endFrame
    ? controller.endFrame * plan.frameRate.denominator / plan.frameRate.numerator
    : 0;
  $("currentTime").textContent = formatTime(seconds);
  $("duration").textContent = formatTime(duration);
  $("seek").value = duration ? Math.round(seconds / duration * 1000) : 0;
  $("playBtn").textContent = controller?.isPlaying ? "Ⅱ" : "▶";
}

function showLegacyFallback(error) {
  failed = true;
  controller?.pause();
  activeAbort?.abort();
  setActive(false);
  $("playBtn").textContent = "▶";
  const toast = $("toast");
  if (toast) {
    toast.textContent = "Vista previa multipista no disponible. Se mantiene el reproductor original. " + (error?.message || "");
    toast.classList.add("show");
  }
}

function queueRender(plan) {
  latestPlan = plan;
  globalThis.vanguardTimelineFrame = plan.frame;
  document.dispatchEvent(new CustomEvent("vanguard:timeline-frame", { detail: { frame: plan.frame, timeSeconds: plan.timeSeconds } }));
  audioMixer?.update(withVideoAudio(plan, globalThis.vanguardAutosave?.getProjectSnapshot?.()));
  if (audioMixer) document.dispatchEvent(new CustomEvent("vanguard:audio-meter", { detail: { levels: audioMixer.getLevels() } }));
  updateTransport(plan);
  if (rendering || !active || failed) return;
  rendering = true;
  const run = async () => {
    while (latestPlan && active && !failed) {
      const current = latestPlan;
      latestPlan = null;
      const version = ++renderVersion;
      activeAbort?.abort();
      const abort = new AbortController();
      activeAbort = abort;
      try {
        const { width, height } = dimensions();
        const context = canvas.getContext("2d");
        await renderBrowserTimelinePlanToCanvas(current, {
          context, width, height, decoder, signal: abort.signal, background: "#080b11",
        });
        if (version === renderVersion && !abort.signal.aborted &&
            current.videoLayers.length === 0 && current.textLayers.length === 0) {
          context.clearRect(0, 0, width, height);
        }
      } catch (error) {
        if (error?.name !== "AbortError") showLegacyFallback(error);
      }
    }
    rendering = false;
  };
  run().catch(showLegacyFallback);
}

function disposeEngine() {
  controller?.dispose();
  controller = null;
  activeAbort?.abort();
  activeAbort = null;
  decoder?.dispose();
  decoder = null;
  audioMixer?.dispose();
  if (globalThis.vanguardAudioMixer === audioMixer) delete globalThis.vanguardAudioMixer;
  audioMixer = null;
  latestPlan = null;
  rendering = false;
  failed = false;
  androidFrameOnlyPlayback = false;
  androidNativeAudioPlaybackPending = false;
  projectId = null;
  setActive(false);
}

function initialize(project, { forceRecreate = false } = {}) {
  if (!project?.id || !Array.isArray(project.sequences) || !project.sequences.length) return;
  const sequence = project.sequences.find(item => item.id === project.activeSequenceId) || project.sequences[0];
  const videoClips = sequence.tracks
    .filter(track => track.type === "video" && track.enabled !== false)
    .flatMap(track => track.clips);
  const audioClips = sequence.tracks
    .filter(track => track.type === "audio" && track.enabled !== false)
    .flatMap(track => track.clips);
  const registry = globalThis.vanguardAutosave?.mediaRegistry;
  const mediaById = new Map((project.media || []).map(media => [media.id, media]));
  const hasRegisteredSources = [...videoClips, ...audioClips]
    .some(clip => clip.mediaId && registry?.resolve(clip.mediaId));
  const hasAndroidSources = androidMediaEngine.isAvailable() && videoClips.some(clip =>
    mediaById.get(clip.mediaId)?.source?.kind === "android-content-uri" &&
    typeof mediaById.get(clip.mediaId)?.source?.uri === "string"
  );
  const hasAndroidAudioSources = androidMediaEngine.isAvailable() &&
    hasAndroidContentUriAudioSources(audioClips, mediaById);
  const hasAndroidNativeAudioPending = hasAndroidAudioSources;
  if (!hasTimelinePreviewContent({ videoClips, audioClips }) ||
      (!hasRegisteredSources && !hasAndroidSources && !hasAndroidAudioSources)) {
    if (active || controller) disposeEngine();
    return;
  }
  if (canReuseTimelinePreviewEngine({ currentProjectId: projectId, nextProjectId: project.id, hasController: Boolean(controller), failed, forceRecreate })) {
    androidFrameOnlyPlayback = hasAndroidSources;
    androidNativeAudioPlaybackPending = hasAndroidAudioSources;
    const previousFrame = controller.currentFrame;
    controller.setProject(project, sequence.id);
    controller.seek(Math.min(previousFrame, controller.endFrame));
    return;
  }
  disposeEngine();
  androidFrameOnlyPlayback = hasAndroidSources;
  androidNativeAudioPlaybackPending = hasAndroidAudioSources;
  try {
    const browserDecoder = hasRegisteredSources
      ? createBrowserFrameDecoder({ registry, maxCachedFrames: 18, maxCacheBytes: 48 * 1024 * 1024 })
      : null;
    const androidDecoder = hasAndroidSources
      ? createAndroidFrameDecoder({ engine: androidMediaEngine, mediaById, maxCachedFrames: 12, maxCacheBytes: 48 * 1024 * 1024 })
      : null;
    decoder = {
      getFrame(layer, options) {
        const media = mediaById.get(layer.mediaId);
        if (media?.source?.kind === "android-content-uri") {
          return androidDecoder ? androidDecoder.getFrame(layer, options) : Promise.resolve(null);
        }
        return browserDecoder ? browserDecoder.getFrame(layer, options) : Promise.resolve(null);
      },
      dispose() {
        browserDecoder?.dispose();
        androidDecoder?.dispose();
      },
    };
    audioMixer = createBrowserAudioMixer({
      registry,
      onError: error => { const toast=$("toast"); if(toast){toast.textContent="No se pudo reproducir una capa de audio: "+(error?.message||"formato no compatible");toast.classList.add("show");} },
      onStateChange: state => {
        if (state !== "running" && controller?.isPlaying) {
          controller.pause();
          audioMixer?.pause();
          $("playBtn").textContent = "▶";
          const toast = $("toast");
          if (toast) {
            toast.textContent = "El audio se ha interrumpido (" + state + "). Pulsa reproducir para reanudar.";
            toast.classList.add("show");
          }
        }
      },
    });
    globalThis.vanguardAudioMixer = audioMixer;
    projectId = project.id;
    controller = new TimelinePlaybackController({
      project, sequenceId: sequence.id,
      requestFrame: callback => requestAnimationFrame(callback),
      cancelFrame: id => cancelAnimationFrame(id),
      now: () => audioMixer.getClockTimeMs(),
      onFrame: queueRender,
      minimumEndFrame: () => {
        const { numerator, denominator } = project.settings.frameRate;
        return (globalThis.vanguardExtraEnd?.() || 0) * numerator / denominator;
      },
    });
    setActive(true);
    controller.seek(0);
    legacyVideo?.pause();
    $("previewSubtitle").textContent = (hasAndroidSources || hasAndroidAudioSources
      ? "Medios Android · reproducción continua pendiente"
      : "Vista previa multipista") + " · " + videoClips.length + " clip(s)";
  } catch (error) {
    showLegacyFallback(error);
  }
}



async function importAndroidMedia(kind, { trackId = null } = {}) {
  const api = globalThis.vanguardAutosave;
  if (!api) throw new Error("El sistema de proyectos todavía se está iniciando.");
  const selected = await androidMediaEngine.pickMedia({ kind });
  if (selected.cancelled) return;
  const metadata = await androidMediaEngine.inspectMedia(selected.uri);
  const expectedTrack = metadata.tracks.find(track => track.mimeType.startsWith(kind + "/"));
  if (!expectedTrack) throw new Error("El archivo seleccionado no contiene una pista de " + (kind === "video" ? "vídeo." : "audio."));
  const durationUs = expectedTrack.durationUs || metadata.durationUs;
  if (!Number.isFinite(durationUs) || durationUs <= 0) throw new Error("No se pudo determinar la duración del medio.");
  const integrity = await androidMediaEngine.hashMedia(selected.uri);
  if (selected.size !== undefined && selected.size !== integrity.size) {
    throw new Error("El tamaño del medio cambió durante la importación. Vuelve a seleccionarlo.");
  }
  const mediaId = "media-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
  const media = {
    id: mediaId,
    uri: selected.uri,
    name: selected.name,
    mimeType: selected.mimeType,
    size: integrity.size,
    sha256: integrity.sha256,
  };
  const project = api.getProjectSnapshot();
  if (!project) throw new Error("No hay un proyecto activo para importar el medio.");
  const result = kind === "video"
    ? appendAndroidVideoMediaToProject(project, media, durationUs / 1_000_000, trackId ? { trackId, timelineStartFrame: 0 } : {})
    : appendAndroidAudioMediaToProject(project, media, durationUs / 1_000_000);
  api.setProjectSnapshot(result.project);
  document.dispatchEvent(new CustomEvent("vanguard:media-ready", { detail: { mediaIds: [mediaId] } }));
  const toast = $("toast");
  if (toast) {
    toast.textContent = (kind === "video" ? "Vídeo" : "Audio") + " añadido al proyecto: " + selected.name;
    toast.classList.add("show");
  }
}

async function importAdditionalAudio(files) {
  const api = globalThis.vanguardAutosave;
  if (!api) {
    const toast = $("toast");
    if (toast) { toast.textContent = "El sistema de proyectos todavía se está iniciando."; toast.classList.add("show"); }
    return;
  }
  return importAudioFiles(files, { autosave: api, documentRef: document });
}

async function importAdditionalVideos(files, { trackId = null } = {}) {
  const api = globalThis.vanguardAutosave;
  const registry = api?.mediaRegistry;
  if (!api || !registry) {
    $("toast").textContent = "El sistema de proyectos todavía se está iniciando.";
    $("toast").classList.add("show");
    return;
  }
  let project = api.getProjectSnapshot();
  const imported = [];
  const failures = [];
  for (const file of files) {
    let mediaId = null;
    try {
      if (!file.type.startsWith("video/")) throw new Error("No es un archivo de vídeo compatible.");
      const sha256 = await calculateMediaSha256(file);
      mediaId = "media-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
      const registered = registry.register(mediaId, file, {
        name: file.name, type: file.type, size: file.size,
        lastModified: file.lastModified, sha256,
      });
      const duration = await readBrowserVideoDuration(registered.url);
      const result = appendVideoMediaToProject(project, {
        id: mediaId, name: file.name, mimeType: file.type,
        size: file.size, lastModified: file.lastModified, sha256,
      }, duration, trackId ? { trackId, timelineStartFrame: 0 } : {});
      project = result.project;
      imported.push({ mediaId, name: file.name });
    } catch (error) {
      if (mediaId) {
        try { registry.remove(mediaId, { force: true }); } catch {}
      }
      failures.push(file.name + ": " + (error?.message || "error de importación"));
    }
  }
  if (imported.length) {
    api.setProjectSnapshot(project);
    document.dispatchEvent(new CustomEvent("vanguard:media-ready", {
      detail: { mediaIds: imported.map(item => item.mediaId) },
    }));
  }
  const message = imported.length
    ? imported.length + " vídeo(s) añadido(s) a la línea de tiempo" + (failures.length ? ". " + failures.join(" · ") : ".")
    : "No se importó ningún vídeo. " + failures.join(" · ");
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
}

$("addPipMediaBtn")?.addEventListener("click", () => {
  $("addVideoTrack")?.click();
  const project = globalThis.vanguardAutosave?.getProjectSnapshot?.();
  const sequence = project?.sequences?.find(item => item.id === project.activeSequenceId) || project?.sequences?.[0];
  const pipTrack = [...(sequence?.tracks || [])].reverse().find(track => track.type === "video" && track.clips.length === 0);
  if (!pipTrack) {
    const toast = $("toast"); if (toast) { toast.textContent = "No se pudo crear la pista PIP."; toast.classList.add("show"); }
    return;
  }
  pipImportTrackId = pipTrack.id;
  if (androidMediaEngine.isAvailable()) {
    void importAndroidMedia("video", { trackId: pipImportTrackId }).catch(error => { const toast = $("toast"); if (toast) { toast.textContent = error?.message || "No se pudo importar el vídeo PIP."; toast.classList.add("show"); } }).finally(() => { pipImportTrackId = null; });
  } else $("multiMediaInput")?.click();
});
$("addMultipleMediaBtn")?.addEventListener("click", () => {
  if (androidMediaEngine.isAvailable()) {
    void importAndroidMedia("video").catch(error => {
      const toast = $("toast"); if (toast) { toast.textContent = error?.message || "No se pudo importar el vídeo."; toast.classList.add("show"); }
    });
  } else $("multiMediaInput")?.click();
});
$("addAudioMediaBtn")?.addEventListener("click", () => {
  if (androidMediaEngine.isAvailable()) {
    void importAndroidMedia("audio").catch(error => {
      const toast = $("toast"); if (toast) { toast.textContent = error?.message || "No se pudo importar el audio."; toast.classList.add("show"); }
    });
  } else $("audioMediaInput")?.click();
});
$("audioMediaInput")?.addEventListener("change",event=>{const files=Array.from(event.target.files||[]);if(files.length)importAdditionalAudio(files).catch(error=>{const toast=$("toast");toast.textContent=error?.message||"No se pudo importar el audio.";toast.classList.add("show");}).finally(()=>{event.target.value="";});});
$("multiMediaInput")?.addEventListener("change", event => {
  const files = Array.from(event.target.files || []);
  const targetTrackId = pipImportTrackId;
  if (files.length) importAdditionalVideos(files, { trackId: targetTrackId }).catch(error => {
    const toast = $("toast");
    toast.textContent = error?.message || "No se pudieron importar los vídeos.";
    toast.classList.add("show");
  }).finally(() => { event.target.value = ""; pipImportTrackId = null; });
});

function refresh(event) {
  const project = event?.detail?.project || globalThis.vanguardAutosave?.getProjectSnapshot?.();
  if (project) initialize(project, { forceRecreate: event?.type === "vanguard:media-ready" || event?.type === "vanguard:project-loaded" });
}

document.addEventListener("vanguard:autosave-ready", refresh);
document.addEventListener("vanguard:media-ready", refresh);
document.addEventListener("vanguard:project-loaded", refresh);
document.addEventListener("vanguard:timeline-changed", refresh);

$("playBtn")?.addEventListener("click", event => {
  if (!active || failed || !controller) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (controller.isPlaying) {
    controller.pause();
    audioMixer?.pause();
    $("playBtn").textContent = "▶";
    return;
  }
  const playbackBlockReason = getContinuousPreviewBlockReason({
    hasAndroidFrameOnlyVideo: androidFrameOnlyPlayback,
    hasAndroidNativeAudioPending: androidNativeAudioPlaybackPending,
  });
  if (playbackBlockReason) {
    const toast = $("toast");
    if (toast) {
      toast.textContent = playbackBlockReason === "android-native-audio-pending"
        ? "El audio importado desde Android todavía no está conectado al mezclador nativo. El archivo se conserva en el proyecto, pero no puede reproducirse en la línea de tiempo."
        : "El vídeo importado desde Android todavía usa extracción de fotogramas y no admite reproducción continua. El archivo se conserva en el proyecto.";
      toast.classList.add("show");
    }
    return;
  }
  $("playBtn").textContent = "…";
  void (async () => {
    try {
      await audioMixer?.play();
      if (!active || failed || !controller || controller.isPlaying) return;
      controller.play();
      $("playBtn").textContent = "Ⅱ";
    } catch (error) {
      const toast = $("toast");
      if (toast) {
        toast.textContent = "No se pudo iniciar el audio: " + (error?.message || "error del dispositivo");
        toast.classList.add("show");
      }
      $("playBtn").textContent = "▶";
    }
  })();
}, true);

$("seek")?.addEventListener("input", event => {
  if (!active || failed || !controller) return;
  event.stopImmediatePropagation();
  audioMixer?.resync();
  controller.seek(Math.round(controller.endFrame * Number(event.target.value) / 1000));
}, true);

window.addEventListener("resize", () => {
  if (active && latestPlan) queueRender(latestPlan);
});
window.addEventListener("beforeunload", disposeEngine);

document.addEventListener("vanguard:timeline-seek", event => {
  if (controller && !failed) controller.seek(Math.min(event.detail.frame, controller.endFrame));
});
