import { TimelinePlaybackController } from "../core/timeline-playback-controller.mjs";
import { createBrowserFrameDecoder } from "./browser-frame-decoder.mjs";
import { renderBrowserTimelinePlanToCanvas } from "./browser-timeline-renderer.mjs";

const $ = id => document.getElementById(id);
const frame = $("videoFrame");
const legacyVideo = $("video");
const canvas = document.createElement("canvas");
canvas.className = "vcut-multipista-canvas";
canvas.setAttribute("aria-label", "Vista previa multipista");
canvas.hidden = true;
frame?.insertBefore(canvas, $("emptyState") || null);

let controller = null;
let decoder = null;
let projectId = null;
let latestPlan = null;
let rendering = false;
let renderVersion = 0;
let activeAbort = null;
let active = false;
let failed = false;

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
  const playhead = document.querySelector(".vcut-playhead");
  if (playhead) playhead.style.left = seconds * 70 + "px";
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
  latestPlan = null;
  rendering = false;
  failed = false;
  projectId = null;
  setActive(false);
}

function initialize(project) {
  if (!project?.id || !Array.isArray(project.sequences) || !project.sequences.length) return;
  const sequence = project.sequences.find(item => item.id === project.activeSequenceId) || project.sequences[0];
  const videoClips = sequence.tracks
    .filter(track => track.type === "video" && track.enabled !== false)
    .flatMap(track => track.clips);
  const registry = globalThis.vanguardAutosave?.mediaRegistry;
  const hasRegisteredSources = videoClips.some(clip => clip.mediaId && registry?.resolve(clip.mediaId));
  if (!videoClips.length || !hasRegisteredSources) {
    if (active || controller) disposeEngine();
    return;
  }
  if (projectId === project.id && controller) {
    const previousFrame = controller.currentFrame;
    controller.setProject(project, sequence.id);
    controller.seek(Math.min(previousFrame, controller.endFrame));
    return;
  }
  disposeEngine();
  try {
    if (!registry) return;
    decoder = createBrowserFrameDecoder({ registry, maxCachedFrames: 18, maxCacheBytes: 48 * 1024 * 1024 });
    projectId = project.id;
    controller = new TimelinePlaybackController({
      project, sequenceId: sequence.id,
      requestFrame: callback => requestAnimationFrame(callback),
      cancelFrame: id => cancelAnimationFrame(id),
      onFrame: queueRender,
    });
    setActive(true);
    controller.seek(0);
    legacyVideo?.pause();
    $("previewSubtitle").textContent = "Vista previa multipista · " + videoClips.length + " clip(s)";
  } catch (error) {
    showLegacyFallback(error);
  }
}

function refresh(event) {
  const project = event?.detail?.project || globalThis.vanguardAutosave?.getProjectSnapshot?.();
  if (project) initialize(project);
}

document.addEventListener("vanguard:autosave-ready", refresh);
document.addEventListener("vanguard:media-ready", refresh);
document.addEventListener("vanguard:project-loaded", refresh);
document.addEventListener("vanguard:timeline-changed", refresh);

$("playBtn")?.addEventListener("click", event => {
  if (!active || failed || !controller) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (controller.isPlaying) controller.pause();
  else controller.play();
  $("playBtn").textContent = controller.isPlaying ? "Ⅱ" : "▶";
}, true);

$("seek")?.addEventListener("input", event => {
  if (!active || failed || !controller) return;
  event.stopImmediatePropagation();
  controller.seek(Math.round(controller.endFrame * Number(event.target.value) / 1000));
}, true);

window.addEventListener("resize", () => {
  if (active && latestPlan) queueRender(latestPlan);
});
window.addEventListener("beforeunload", disposeEngine);
