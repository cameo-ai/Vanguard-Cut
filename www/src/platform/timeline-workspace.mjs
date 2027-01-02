import { rippleClips } from "../core/ripple.mjs";
import { createEditorState, EditorHistory } from "../core/editor-state.mjs";
import { evaluateClipSourceFrame } from "../core/time-remap.mjs";
import { drawAudioAutomationOverlay, attachAudioAutomationEditing } from "./audio-automation-overlay.mjs";
import { timelineRows } from "../core/timeline-rows.mjs";
import { snapTimelineFrame } from "../core/timeline-snapping.mjs";
import { resolvePlayheadFrame, evaluateAutomation } from "../core/timeline-playback.mjs";
import { createRetimingInspector } from "./retiming-inspector.mjs";

const $ = id => document.getElementById(id);
const video = $("video");
const tracksHost = $("timelineTracks");
const labelsHost = $("trackLabels");
const fpsFallback = 30;

let history = null;
let selected = null;
let selectedClips = [];
let selectedTrackId = null;
let zoom = 100;
let snappingEnabled = true;
const snapThresholdPx = 10;
let nextTrackNumber = 2;
let audioInspectorUpdating = false;
const waveformJobs = new Set();
let initializedProjectId = null;

function makeId(prefix) {
  return prefix + "-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 8));
}
function currentProject() {
  return globalThis.vanguardAutosave?.getProjectSnapshot?.() || null;
}
function fpsOf(project) {
  const rate = project?.settings?.frameRate;
  return rate?.numerator && rate?.denominator ? rate.numerator / rate.denominator : fpsFallback;
}
function activeSequence(state) {
  return state.project.sequences.find(item => item.id === state.activeSequenceId) || state.project.sequences[0];
}
function allClips(state) {
  return activeSequence(state).tracks.flatMap(track => track.clips.map(clip => ({ track, clip })));
}
function mediaName(project, clip) {
  return project.media.find(media => media.id === clip.mediaId)?.name || clip.content || "Clip";
}
function frameRate() {
  return history ? fpsOf(history.state.project) : fpsFallback;
}
function currentPlayheadFrame() {
  if (!history) return Math.round((video?.currentTime || 0) * fpsFallback);
  return resolvePlayheadFrame(globalThis.vanguardTimelineFrame, video?.currentTime || 0, history.state.project);
}
function pxPerSecond() {
  return 70 * zoom / 100;
}
function timelineDurationSeconds() {
  if (!history) return 10;
  return Math.max(10, ...allClips(history.state).map(({ clip }) => (clip.timelineStartFrame + clip.durationFrames) / frameRate()));
}
function syncAutosave() {
  const api = globalThis.vanguardAutosave;
  if (api?.setProjectSnapshot && history) api.setProjectSnapshot(history.state.project);
}
function updateHistoryButtons() {
  $("undoEdit").disabled = !history?.canUndo;
  $("redoEdit").disabled = !history?.canRedo;
  $("splitAtPlayhead").disabled = !history;
  $("rippleDeleteSelected").disabled = !history || selectedClips.length === 0 && !selected;
  const linkButton = $("linkSelectedClips");
  if (linkButton) linkButton.disabled = selectedClips.length < 2;
  const selectedGroups = new Set(selectedClips.map(ref => allClips(history.state).find(item => item.clip.id === ref.clipId)?.clip.linkedGroupId).filter(Boolean));
  const unlinkButton = $("unlinkSelectedClips");
  if (unlinkButton) unlinkButton.disabled = selectedGroups.size !== 1;
  $("addVideoTrack").disabled = !history;
  $("addAudioTrack").disabled = !history;
  $("addTextTrack").disabled = !history;
}
function execute(command) {
  if (!history) return;
  try {
    history.execute(command);
    const currentClips = allClips(history.state);
    selectedClips = selectedClips.map(ref => {
      const item = currentClips.find(entry => entry.clip.id === ref.clipId);
      return item ? { trackId: item.track.id, clipId: item.clip.id } : null;
    }).filter(Boolean);
    const currentSelected = selected ? currentClips.find(item => item.clip.id === selected.clipId) : null;
    selected = currentSelected ? { trackId: currentSelected.track.id, clipId: currentSelected.clip.id } : (selectedClips[0] || null);
    render();
    syncAutosave();
    document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
  } catch (error) {
    notify(error.message || "No se pudo aplicar la operación.");
  }
}
function resolveDropFrame(desiredFrame, movingClipId, bypass = false) {
  if (!snappingEnabled || bypass || !history) return desiredFrame;
  const state = history.state;
  const result = snapTimelineFrame({
    desiredFrame,
    pixelsPerFrame: pxPerSecond() / frameRate(),
    thresholdPx: snapThresholdPx,
    playheadFrame: currentPlayheadFrame(),
    clips: allClips(state).map(({ clip }) => clip),
    markers: state.project.markers || [],
    excludeClipId: movingClipId,
  });
  return result.frame;
}
function updateSnappingButton() {
  const button = $("toggleSnapping");
  if (!button) return;
  button.textContent = snappingEnabled ? "Imán: activo" : "Imán: libre";
  button.classList.toggle("active", snappingEnabled);
  button.setAttribute("aria-pressed", String(snappingEnabled));
  button.title = snappingEnabled
    ? "Ajuste magnético activo · Alt al soltar para movimiento libre"
    : "Ajuste magnético desactivado · movimiento libre";
}
function notify(message) {
  message = ({ "Clip can only move between tracks of the same type.": "Un clip solo puede ir a una pista de su mismo tipo.",
    "Track is locked.": "La pista está bloqueada." })[message] || message;
  const toast = $("toast");
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add("show");
}
function initialize(project) {
  if (!project || !Array.isArray(project.sequences) || !project.sequences.length) return;
  try {
    history = new EditorHistory(createEditorState(project), { limit: 100 });
    initializedProjectId = project.id;
    selected = null;
    selectedClips = [];
    selectedTrackId = project.sequences[0]?.tracks.find(track => track.type === "audio")?.id || null;
    nextTrackNumber = 2;
    render();
    document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
  } catch (error) {
    notify("No se pudo inicializar la línea de tiempo: " + error.message);
  }
}
const videoThumbnailCache = new Map();

async function getVideoThumbnailFrames(clip, fps) {
  const key = [clip.mediaId, clip.sourceInFrame ?? 0, clip.sourceOutFrame ?? '', clip.durationFrames, JSON.stringify(clip.timeRemap ?? null), fps].join(':');
  if (videoThumbnailCache.has(key)) return videoThumbnailCache.get(key);
  const task = (async () => {
    const media = globalThis.vanguardAutosave?.mediaRegistry?.resolve?.(clip.mediaId);
    if (!media?.url || typeof document === 'undefined') return [];
    const source = document.createElement('video');
    source.muted = true; source.playsInline = true; source.preload = 'auto'; source.src = media.url;
    const waitFor = name => new Promise((resolve, reject) => {
      const done = () => { clean(); resolve(); };
      const fail = () => { clean(); reject(new Error('Video frame unavailable')); };
      const clean = () => { source.removeEventListener(name, done); source.removeEventListener('error', fail); };
      source.addEventListener(name, done, { once: true }); source.addEventListener('error', fail, { once: true });
    });
    try {
      if (source.readyState < 1) await waitFor('loadedmetadata');
      if (!Number.isFinite(source.duration) || source.duration <= 0) return [];
      const frames = [];
      for (let i = 0; i < 6; i += 1) {
        const relativeFrame = clip.durationFrames * (i + 0.5) / 6;
        const sourceFrame = evaluateClipSourceFrame(clip, relativeFrame);
        const time = Math.max(0, Math.min(source.duration, sourceFrame / fps));
        if (Math.abs(source.currentTime - time) > 0.04) { const seek = waitFor('seeked'); source.currentTime = time; await seek; }
        else if (source.readyState < 2) await waitFor('loadeddata');
        const canvas = document.createElement('canvas'); canvas.width = 112; canvas.height = 56;
        const ctx = canvas.getContext('2d');
        if (ctx && source.videoWidth && source.videoHeight) {
          const scale = Math.max(112 / source.videoWidth, 56 / source.videoHeight);
          const width = source.videoWidth * scale, height = source.videoHeight * scale;
          ctx.drawImage(source, (112 - width) / 2, (56 - height) / 2, width, height);
          frames.push(canvas.toDataURL('image/jpeg', 0.6));
        }
      }
      return frames;
    } catch { return []; }
    finally { source.pause(); source.removeAttribute('src'); source.load(); }
  })();
  videoThumbnailCache.set(key, task);
  const frames = await task;
  if (!frames.length) videoThumbnailCache.delete(key);
  return frames;
}

function attachVideoThumbnails(block, clip, fps) {
  if (!clip.mediaId) return;
  block.classList.add('vcut-video-clip'); block.textContent = '';
  const strip = document.createElement('span'); strip.className = 'vcut-video-thumbnails'; strip.setAttribute('aria-hidden', 'true');
  const caption = document.createElement('span'); caption.className = 'vcut-clip-caption';
  caption.textContent = mediaName(history.state.project, clip); block.append(strip, caption);
  getVideoThumbnailFrames(clip, fps).then(frames => {
    if (!block.isConnected || !frames.length) return;
    strip.replaceChildren(...frames.map(src => { const frame = document.createElement('span'); frame.className = 'vcut-video-thumbnail'; frame.style.backgroundImage = 'url("' + src + '")'; return frame; }));
    block.classList.add('has-video-thumbnails');
  });
}
function render() {
  if (!history || !tracksHost || !labelsHost) return;
  const state = history.state;
  const sequence = activeSequence(state);
  const fps = frameRate();
  const width = Math.max(600, timelineDurationSeconds() * pxPerSecond() + 100);
  tracksHost.style.overflowX = "auto";
  tracksHost.style.overflowY = "hidden";
  tracksHost.querySelectorAll(".vcut-track-lane, .vcut-playhead, .vcut-ruler-marker").forEach(node => node.remove());
  labelsHost.querySelectorAll(".vcut-track-label").forEach(node => node.remove());

  const ruler = $("ruler");
  ruler.style.width = width + "px";
  ruler.replaceChildren();
  const seconds = Math.ceil(timelineDurationSeconds());
  const step = zoom >= 150 ? 1 : zoom >= 75 ? 5 : 10;
  for (let second = 0; second <= seconds; second += step) {
    const mark = document.createElement("span");
    mark.textContent = String(Math.floor(second / 60)).padStart(2, "0") + ":" + String(second % 60).padStart(2, "0");
    mark.style.position = "absolute";
    mark.style.left = (second * pxPerSecond()) + "px";
    ruler.append(mark);
  }
  ruler.style.position = "relative";
  ruler.style.minWidth = width + "px";

  timelineRows(sequence.tracks).forEach(({ track, clips: rowClips, name, first }) => {
    const label = document.createElement("div");
    label.className = "vcut-track-label" + (selectedTrackId === track.id ? " selected" : "");
    label.textContent = name;
    label.title = track.type + (track.locked ? " · bloqueada" : "") + " · Arrastra para reordenar";
    label.draggable = true;
    const deleteTrack = document.createElement("button");
    deleteTrack.type = "button";
    deleteTrack.className = "vcut-track-delete";
    deleteTrack.textContent = "×";
    deleteTrack.title = track.clips.length ? "Vacía la pista antes de eliminarla" : "Eliminar pista vacía";
    deleteTrack.setAttribute("aria-label", "Eliminar pista " + track.name);
    deleteTrack.disabled = track.clips.length > 0;
    deleteTrack.draggable = false;
    deleteTrack.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (track.clips.length) return;
      if (!globalThis.confirm?.("¿Eliminar la pista vacía " + track.name + "?")) return;
      if (selectedTrackId === track.id) selectedTrackId = null;
      execute({ type: "delete-track", trackId: track.id });
    });
    if (first) label.append(deleteTrack);
    if (track.type !== "text") {
      const sound = document.createElement("button");
      const silent = rowClips.length > 0 && rowClips.every(clip => clip.muted === true);
      sound.type = "button"; sound.className = "vcut-track-sound"; sound.textContent = silent ? "🔇" : "🔊";
      sound.title = silent ? "Activar sonido" : "Silenciar pista";
      sound.disabled = !rowClips.length; sound.draggable = false;
      sound.addEventListener("click", event => {
        event.preventDefault(); event.stopPropagation();
        execute({ type: "batch", commands: rowClips.map(clip => ({ type: "set-clip-muted", trackId: track.id, clipId: clip.id, muted: !silent })) });
        document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
      });
      label.append(sound);
    }
    label.addEventListener("click", () => { selectedTrackId = track.id; updateAudioTrackInspector(); render(); });
    label.addEventListener("dragstart", event => {
      event.dataTransfer.setData("application/x-vanguard-track", track.id);
      event.dataTransfer.effectAllowed = "move";
    });
    label.addEventListener("dragover", event => {
      if (event.dataTransfer.types.includes("application/x-vanguard-track")) event.preventDefault();
    });
    label.addEventListener("drop", event => {
      const draggedTrackId = event.dataTransfer.getData("application/x-vanguard-track");
      if (!draggedTrackId || draggedTrackId === track.id) return;
      event.preventDefault();
      const toIndex = sequence.tracks.findIndex(item => item.id === track.id);
      execute({ type: "reorder-track", trackId: draggedTrackId, toIndex });
    });
    labelsHost.append(label);

    const lane = document.createElement("div");
    lane.className = "vcut-track-lane";
    lane.dataset.trackId = track.id;
    lane.dataset.trackType = track.type;
    lane.style.width = width + "px";
    if (first && track.type === "audio") { const meter=document.createElement("div");meter.className="vcut-track-meter";meter.dataset.trackMeter=track.id;const fill=document.createElement("span");meter.append(fill);lane.append(meter); }
    lane.addEventListener("dragover", event => {
      if (!track.locked && track.enabled !== false) event.preventDefault();
    });
    lane.addEventListener("drop", event => {
      event.preventDefault();
      let payload;
      try { payload = JSON.parse(event.dataTransfer.getData("application/x-vanguard-clip")); } catch { return; }
      if (!payload?.clipId || !payload?.trackId) return;
      const startSeconds = Math.max(0, (event.clientX - lane.getBoundingClientRect().left) / pxPerSecond());
      const desiredFrame = Math.round(startSeconds * fps);
      const timelineStartFrame = resolveDropFrame(desiredFrame, payload.clipId, event.altKey);
      if (Array.isArray(payload.clips) && payload.clips.length > 1) {
        if (payload.trackId !== track.id) {
          notify("Para mover una selección múltiple, suelta el clip en su pista original.");
          return;
        }
        const anchor = allClips(history.state).find(item => item.track.id === payload.trackId && item.clip.id === payload.clipId);
        if (!anchor) return;
        const deltaFrames = timelineStartFrame - anchor.clip.timelineStartFrame;
        if (deltaFrames) execute({ type: "move-clips", deltaFrames, clips: payload.clips });
      } else if (payload.trackId === track.id) {
        execute({ type: "move-clip", trackId: track.id, clipId: payload.clipId, timelineStartFrame });
      } else {
        const sequenceTracks = history.state.project.sequences[0].tracks;
        const source = sequenceTracks.find(item => item.id === payload.trackId);
        // Dropped on a track of another type: queue it at the end of the first track of its own type.
        const target = source.type === track.type ? track : sequenceTracks.find(item => item.type === source.type);
        const start = target === track ? timelineStartFrame : Math.max(0, ...target.clips.filter(item => item.id !== payload.clipId).map(item => item.timelineStartFrame + item.durationFrames));
        execute({ type: target.id === source.id ? "move-clip" : "move-clip-to-track", trackId: source.id, targetTrackId: target.id, clipId: payload.clipId, timelineStartFrame: start });
      }
    });

    rowClips.forEach(clip => {
      const block = document.createElement("button");
      block.type = "button";
      block.className = "vcut-clip" + (selectedClips.some(ref => ref.clipId === clip.id) ? " selected" : "");
      block.title = mediaName(state.project, clip) + " · " + (clip.durationFrames / fps).toFixed(2) + " s · Shift+clic para selección múltiple";
      block.draggable = !track.locked && track.enabled !== false;
      block.dataset.clipId = clip.id;
      block.style.left = (clip.timelineStartFrame / fps * pxPerSecond()) + "px";
      block.style.width = Math.max(24, clip.durationFrames / fps * pxPerSecond()) + "px";
      block.textContent = mediaName(state.project, clip);
      block.title = mediaName(state.project, clip) + " · " + (clip.durationFrames / fps).toFixed(2) + " s";
      if (track.type === 'video') attachVideoThumbnails(block, clip, fps);
      const clipIsSelected = selectedClips.some(ref => ref.trackId === track.id && ref.clipId === clip.id);
      if (clipIsSelected && !track.locked && track.enabled !== false) {
        block.style.position = "relative";
        const attachEditHandle = (kind, title, position, label, onDelta) => {
          const handle = document.createElement("span");
          handle.className = "vcut-" + kind + "-handle";
          handle.title = title;
          handle.setAttribute("role", "button");
          handle.setAttribute("aria-label", title);
          handle.tabIndex = 0;
          handle.textContent = label;
          Object.assign(handle.style, {
            position: "absolute", top: "0", bottom: "0", width: kind === "slip" ? "18px" : "7px",
            zIndex: "3", display: "flex", alignItems: "center", justifyContent: "center",
            cursor: "ew-resize", color: "#fff", fontSize: kind === "slip" ? "10px" : "0",
            fontWeight: "700", background: kind === "slip" ? "rgba(18,24,34,.72)" : "rgba(255,255,255,.38)",
            borderRadius: kind === "slip" ? "4px" : "2px",
            ...(position === "left" ? { left: "0" } : position === "right" ? { right: "0" } : { left: "50%", transform: "translateX(-50%)" }),
          });
          handle.addEventListener("pointerdown", event => {
            if (event.button !== 0) return;
            event.preventDefault(); event.stopPropagation();
            const startX = event.clientX;
            const finish = pointerEvent => {
              pointerEvent.preventDefault?.();
              pointerEvent.stopPropagation?.();
              const deltaFrames = Math.round((pointerEvent.clientX - startX) / pxPerSecond() * fps);
              if (deltaFrames) onDelta(deltaFrames);
            };
            document.addEventListener("pointerup", finish, { once: true });
          });
          handle.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); });
          block.append(handle);
        };
        const sourceIn = clip.sourceInFrame ?? 0;
        const sourceOut = clip.sourceOutFrame ?? sourceIn + clip.durationFrames;
        attachEditHandle("trim", "Arrastra hacia dentro para recortar el inicio", "left", "", deltaFrames => {
          if (deltaFrames <= 0 || deltaFrames >= clip.durationFrames) return;
          const nextSourceIn = Math.ceil(evaluateClipSourceFrame(clip, deltaFrames));
          if (nextSourceIn <= sourceIn || nextSourceIn >= sourceOut) return;
          execute({ type: "trim-clip", trackId: track.id, clipId: clip.id, sourceInFrame: nextSourceIn, sourceOutFrame: sourceOut });
        });
        attachEditHandle("trim", "Arrastra hacia dentro para recortar el final", "right", "", deltaFrames => {
          if (deltaFrames >= 0 || -deltaFrames >= clip.durationFrames) return;
          const nextSourceOut = Math.ceil(evaluateClipSourceFrame(clip, clip.durationFrames + deltaFrames));
          if (nextSourceOut <= sourceIn || nextSourceOut >= sourceOut) return;
          execute({ type: "trim-clip", trackId: track.id, clipId: clip.id, sourceInFrame: sourceIn, sourceOutFrame: nextSourceOut });
        });
        attachEditHandle("slip", "Arrastra para cambiar el contenido sin mover el clip (Slip Edit)", "center", "S", deltaFrames => {
          execute({ type: "slip-clip", trackId: track.id, clipId: clip.id, deltaFrames });
        });
      }
      block.addEventListener("click", event => {
        event.stopPropagation();
        const ref = { trackId: track.id, clipId: clip.id };
        if (event.shiftKey) {
          const index = selectedClips.findIndex(item => item.clipId === clip.id);
          if (index >= 0) {
            selectedClips.splice(index, 1);
            if (selected?.clipId === clip.id) selected = selectedClips[selectedClips.length - 1] || null;
          } else {
            selectedClips.push(ref);
            selected = ref;
          }
        } else {
          selected = ref;
          selectedClips = [ref];
        }
        if (track.type === "audio") selectedTrackId = track.id;
        render();
        updateAudioInspector();
      });
      block.addEventListener("dblclick", () => {
        if (video && video.duration) video.currentTime = clip.timelineStartFrame / fps;
      });
      block.addEventListener("dragstart", event => {
        const isSelected = selectedClips.some(ref => ref.clipId === clip.id);
        const clips = isSelected
          ? selectedClips.map(ref => ({ trackId: ref.trackId, clipId: ref.clipId }))
          : [{ trackId: track.id, clipId: clip.id }];
        event.dataTransfer.setData("application/x-vanguard-clip", JSON.stringify({
          trackId: track.id, clipId: clip.id, clips,
        }));
        event.dataTransfer.effectAllowed = "move";
      });
      if (track.type === "audio") {
        block.classList.add("vcut-audio-clip");
        const waveform = document.createElement("canvas");
        waveform.className = "vcut-audio-waveform";
        waveform.dataset.audioWaveformClipId = clip.id;
        waveform.width = Math.max(24, Math.round(clip.durationFrames / fps * pxPerSecond()));
        waveform.height = 28; waveform.setAttribute("aria-label", "Forma de onda, puntos de automatización y tangentes Bézier arrastrables"); block.append(waveform);
        if (!track.locked && track.enabled !== false) attachAudioAutomationEditing(waveform, clip, patch => execute({ type: "set-audio-automation", trackId: track.id, clipId: clip.id, ...patch }));
        const mixer = globalThis.vanguardAudioMixer, jobKey = clip.id + ":" + (clip.mediaId || "");
        if (clip.mediaId && mixer?.getWaveform && !waveformJobs.has(jobKey)) {
          waveformJobs.add(jobKey);
          mixer.getWaveform(clip.mediaId, 96).then(peaks => {
            if (!peaks) return;
            const target = [...tracksHost.querySelectorAll(".vcut-audio-waveform")]
              .find(node => node.dataset.audioWaveformClipId === clip.id);
            if (!target) return;
            const ctx = target.getContext("2d"), mid = target.height / 2;
            ctx.clearRect(0, 0, target.width, target.height);
            ctx.fillStyle = "rgba(224,255,242,.82)";
            const gap = 1, barWidth = Math.max(1, target.width / peaks.length - gap);
            peaks.forEach((peak,index)=>{const h=Math.max(2,peak*(target.height-4));ctx.fillRect(index*(target.width/peaks.length),mid-h/2,barWidth,h);});
            const current = allClips(history.state).find(item => item.clip.id === clip.id);
            if (current) drawAudioAutomationOverlay(target, current.clip);
          }).catch(()=>{}).finally(()=>waveformJobs.delete(jobKey));
        }
        drawAudioAutomationOverlay(waveform, clip);
      }
      lane.append(block);
      const ordered = rowClips;
      const clipIndex = ordered.findIndex(item=>item.id===clip.id);
      const nextClip = ordered[clipIndex+1];
      if (!track.locked && track.enabled !== false && nextClip &&
          clip.timelineStartFrame + clip.durationFrames === nextClip.timelineStartFrame &&
          Number.isSafeInteger(clip.sourceInFrame) && Number.isSafeInteger(clip.sourceOutFrame) &&
          Number.isSafeInteger(nextClip.sourceInFrame) && Number.isSafeInteger(nextClip.sourceOutFrame)) {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.className = "vcut-roll-handle";
        handle.title = "Arrastra para desplazar el corte (Roll Edit)";
        handle.setAttribute("aria-label", "Desplazar punto de corte entre clips");
        handle.style.left = (nextClip.timelineStartFrame / fps * pxPerSecond() - 5) + "px";
        handle.addEventListener("pointerdown", event => {
          event.preventDefault(); event.stopPropagation();
          const startX = event.clientX;
          const finish = pointerEvent => {
            const deltaFrames = Math.round((pointerEvent.clientX - startX) / pxPerSecond() * fps);
            if (deltaFrames) execute({ type:"roll-edit", trackId:track.id, leftClipId:clip.id, rightClipId:nextClip.id, deltaFrames });
          };
          document.addEventListener("pointerup", finish, { once:true });
        });
        lane.append(handle);
      }
    });
    tracksHost.append(lane);
  });

  const playhead = document.createElement("div");
  playhead.className = "vcut-playhead";
  playhead.style.left = (currentPlayheadFrame() / frameRate() * pxPerSecond()) + "px";
  tracksHost.append(playhead);

  (state.project.markers || []).forEach(marker => {
    if (!Number.isSafeInteger(marker?.frame) || marker.frame < 0) return;
    const node = document.createElement("div");
    node.className = "vcut-ruler-marker";
    node.style.left = (marker.frame / fps * pxPerSecond()) + "px";
    node.title = marker.name || "Marcador";
    tracksHost.append(node);
  });
  updateSnappingButton();
  updateHistoryButtons();
  updateAudioInspector();
  updateAudioTrackInspector();
  renderRetimingInspector?.();
}
const renderRetimingInspector = createRetimingInspector({
  container: $("audioTrackControls") || $(".trim-controls"),
  getSelection: () => {
    if (!history || !selected) return null;
    const track = activeSequence(history.state).tracks.find(item => item.id === selected.trackId);
    const clip = track?.clips.find(item => item.id === selected.clipId);
    return track && clip ? { track, clip } : null;
  },
  getFps: frameRate,
  execute,
});
function selectedAudioClip() {
  if(!history||!selected)return null;
  const track=activeSequence(history.state).tracks.find(x=>x.id===selected.trackId);
  const clip=track?.clips.find(x=>x.id===selected.clipId);
  return track?.type==="audio"&&clip?{track,clip}:null;
}
function updateAudioInspector() {
  const panel=$("audioClipControls"),item=selectedAudioClip();if(!panel)return;panel.hidden=!item;$("audioAutomationControls").hidden=!item;if(!item)return;
  audioInspectorUpdating=true;const clip=item.clip;
  $("audioGain").value=Math.round((Number.isFinite(clip.gain)?clip.gain:1)*100);$("audioGainOut").textContent=$("audioGain").value+"%";
  $("audioFadeIn").value=Number(clip.fadeInSeconds)||0;$("audioFadeInOut").textContent=(Number(clip.fadeInSeconds)||0).toFixed(1)+" s";
  $("audioFadeOut").value=Number(clip.fadeOutSeconds)||0;$("audioFadeOutOut").textContent=(Number(clip.fadeOutSeconds)||0).toFixed(1)+" s";
  audioInspectorUpdating=false;updateAudioAutomationInspector();
}
function selectedAudioTrack() {
  if (!history || !selectedTrackId) return null;
  return activeSequence(history.state).tracks.find(track => track.id === selectedTrackId && track.type === "audio") || null;
}
function updateAudioTrackInspector() {
  const panel=$("audioTrackControls"),track=selectedAudioTrack();if(!panel)return;panel.hidden=!track;if(!track)return;
  $("audioTrackName").textContent=track.name;$("audioTrackMute").textContent=track.muted===true?"Activar":"Mute";$("audioTrackMute").classList.toggle("active",track.muted===true);
  $("audioTrackSolo").textContent=track.solo===true?"Solo activo":"Solo";$("audioTrackSolo").classList.toggle("active",track.solo===true);
  $("audioTrackGain").value=Math.round((Number.isFinite(track.gain)?track.gain:1)*100);$("audioTrackGainOut").textContent=$("audioTrackGain").value+"%";
  $("audioTrackPan").value=Math.round((Number.isFinite(track.pan)?track.pan:0)*100);const pan=Number($("audioTrackPan").value);$("audioTrackPanOut").textContent=pan===0?"Centro":pan<0?"Izquierda "+Math.abs(pan)+"%":"Derecha "+pan+"%";
}
function commitAudioTrackSettings(patch) { const track=selectedAudioTrack();if(!track||track.locked||track.enabled===false)return;execute({type:"set-audio-track",trackId:track.id,...patch}); }
function currentAudioClipOffset(item) {
  const frame = Number.isSafeInteger(globalThis.vanguardTimelineFrame) ? globalThis.vanguardTimelineFrame : Math.round((video?.currentTime || 0) * frameRate());
  return Math.max(0, Math.min(item.clip.durationFrames, frame - item.clip.timelineStartFrame));
}
function updateAudioAutomationInspector() {
  const item=selectedAudioClip();if(!item)return;
  const frame=currentAudioClipOffset(item),gainPoints=item.clip.automationGain||[],panPoints=item.clip.automationPan||[];
  $("audioAutomationGain").value=Math.round(evaluateAutomation(gainPoints,frame,1)*100);$("audioAutomationGainOut").textContent=$("audioAutomationGain").value+"%";
  $("audioAutomationPan").value=Math.round(evaluateAutomation(panPoints,frame,0)*100);
  const pan=Number($("audioAutomationPan").value);$("audioAutomationPanOut").textContent=pan===0?"Centro":pan<0?"Izquierda "+Math.abs(pan)+"%":"Derecha "+pan+"%";
  $("audioAutomationPosition").textContent="Fotograma "+frame+" · "+gainPoints.length+" puntos de volumen · "+panPoints.length+" de panorama";
  const segments=[gainPoints,panPoints].map(points=>points.findIndex((point,index)=>point.frame===frame&&index<points.length-1)).filter(index=>index>=0);
  const bezierButton=$("toggleAudioBezier");
  if(bezierButton){
    const activePoints=[gainPoints,panPoints].filter(points=>points.some((point,index)=>point.frame===frame&&index<points.length-1));
    const allBezier=activePoints.length>0&&activePoints.every(points=>points.find((point,index)=>point.frame===frame&&index<points.length-1)?.interpolation==="bezier");
    bezierButton.disabled=segments.length===0||item.track.locked||item.track.enabled===false;
    bezierButton.textContent=allBezier?"Usar interpolación lineal":"Activar curva Bézier";
  }
}
function toggleAudioBezier() {
  const item=selectedAudioClip();if(!item||item.track.locked||item.track.enabled===false)return;
  const frame=currentAudioClipOffset(item),gain=[...(item.clip.automationGain||[])],pan=[...(item.clip.automationPan||[])];
  const arrays=[gain,pan].filter(points=>points.some((point,index)=>point.frame===frame&&index<points.length-1));
  if(!arrays.length)return;
  const allBezier=arrays.every(points=>points.find((point,index)=>point.frame===frame&&index<points.length-1)?.interpolation==="bezier");
  const interpolation=allBezier?"linear":"bezier";
  for(const points of arrays){const index=points.findIndex((point,i)=>point.frame===frame&&i<points.length-1);points[index]={...points[index],interpolation};}
  execute({type:"set-audio-automation",trackId:item.track.id,clipId:item.clip.id,automationGain:gain,automationPan:pan});
}
function setAutomationKeyframe() {
  const item=selectedAudioClip();if(!item||item.track.locked||item.track.enabled===false)return;
  const frame=currentAudioClipOffset(item),gain=[...(item.clip.automationGain||[])],pan=[...(item.clip.automationPan||[])];
  const upsert=(points,value)=>{const index=points.findIndex(point=>point.frame===frame);if(index>=0)points[index]={...points[index],frame,value};else points.push({frame,value});points.sort((a,b)=>a.frame-b.frame);return points;};
  execute({type:"set-audio-automation",trackId:item.track.id,clipId:item.clip.id,automationGain:upsert(gain,Number($("audioAutomationGain").value)/100),automationPan:upsert(pan,Number($("audioAutomationPan").value)/100)});
}
function removeAutomationKeyframe() {
  const item=selectedAudioClip();if(!item||item.track.locked||item.track.enabled===false)return;
  const frame=currentAudioClipOffset(item),gain=(item.clip.automationGain||[]).filter(point=>point.frame!==frame),pan=(item.clip.automationPan||[]).filter(point=>point.frame!==frame);
  if(gain.length===(item.clip.automationGain||[]).length&&pan.length===(item.clip.automationPan||[]).length)return;
  execute({type:"set-audio-automation",trackId:item.track.id,clipId:item.clip.id,automationGain:gain,automationPan:pan});
}
function commitAudioSettings() {
  if(audioInspectorUpdating||!history)return;const item=selectedAudioClip();if(!item||item.track.locked||item.track.enabled===false)return;
  execute({type:"set-audio-clip",trackId:item.track.id,clipId:item.clip.id,gain:Number($("audioGain").value)/100,fadeInSeconds:Number($("audioFadeIn").value),fadeOutSeconds:Number($("audioFadeOut").value)});
}
function addTrack(type) {
  if (!history) return;
  const sequence = activeSequence(history.state);
  const sameType = sequence.tracks.filter(track => track.type === type).length;
  const prefix = type === "video" ? "V" : type === "audio" ? "A" : type === "text" ? "T" : "G";
  const trackId = makeId("track");
  execute({ type: "add-track", trackType: type, trackId, name: prefix + (sameType + 1) });
}
function linkSelectedClips() {
  if (!history || selectedClips.length < 2) return;
  execute({
    type: "link-clips",
    linkedGroupId: makeId("group"),
    clips: selectedClips.map(ref => ({ trackId: ref.trackId, clipId: ref.clipId })),
  });
}
function unlinkSelectedClips() {
  if (!history || !selectedClips.length) return;
  const items = selectedClips.map(ref => allClips(history.state).find(item => item.clip.id === ref.clipId)).filter(Boolean);
  const groups = new Set(items.map(item => item.clip.linkedGroupId).filter(Boolean));
  if (groups.size !== 1) return;
  execute({ type: "unlink-clips", linkedGroupId: [...groups][0] });
}
function rippleDeleteSelected() {
  if (!history) return;
  const clips = allClips(history.state);
  const refs = selectedClips.length ? selectedClips : (selected ? [selected] : []);
  const seen = new Set();
  const chosen = refs.map(ref => clips.find(item => item.clip.id === ref.clipId)).filter(Boolean);
  const targets = [...new Map(chosen.flatMap(item => [item, ...companionsOf(item)]).map(item => [item.clip.id, item])).values()]
    .filter(item => {
      const key = item.clip.linkedGroupId
        ? "group:" + item.clip.linkedGroupId
        : "clip:" + item.track.id + ":" + item.clip.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.clip.timelineStartFrame - a.clip.timelineStartFrame);
  if (!targets.length) return;
  const commands = targets.map(item => ({
    type: "ripple-delete", trackId: item.track.id, clipId: item.clip.id,
  }));
  execute(commands.length === 1 ? commands[0] : { type: "batch", commands });
}
function splitSelected() {
  if (!history) return;
  // Split the selected clip if the playhead is inside it, otherwise whatever is under the playhead (video first).
  const at = currentPlayheadFrame();
  const under = allClips(history.state).filter(({ track, clip }) => track.type !== "text" &&
    at > clip.timelineStartFrame && at < clip.timelineStartFrame + clip.durationFrames);
  const item = under.find(entry => entry.clip.id === selected?.clipId) ||
    under.find(entry => entry.track.type === "video") || under[0];
  if (!item) { notify("Coloca el cursor dentro de un clip para dividirlo."); return; }
  if (item.track.type === "text" || !Number.isSafeInteger(item.clip.sourceInFrame) || !Number.isSafeInteger(item.clip.sourceOutFrame)) {
    notify("El corte de clips de texto se habilitará en una próxima iteración.");
    return;
  }
  const frame = currentPlayheadFrame();
  try {
    const commands = [item, ...companionsOf(item).filter(({ clip }) => frame > clip.timelineStartFrame && frame < clip.timelineStartFrame + clip.durationFrames)].map(entry => ({
      type: "split-clip", trackId: entry.track.id, clipId: entry.clip.id, splitFrame: frame, newClipId: makeId("clip") }));
    history.execute(commands.length === 1 ? commands[0] : { type: "batch", commands });
    render();
    syncAutosave();
    document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
  } catch (error) {
    notify(error.message || "Coloca el cabezal dentro del clip para dividirlo.");
  }
}
function undo() {
  if (!history?.canUndo) return;
  history.undo();
  selected = null;
  selectedClips = [];
  render();
  syncAutosave();
  document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
}
function redo() {
  if (!history?.canRedo) return;
  history.redo();
  selected = null;
  selectedClips = [];
  render();
  syncAutosave();
  document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
}
function setZoom(next) {
  zoom = Math.max(25, Math.min(300, next));
  $("zoomLabel").textContent = zoom + "%";
  render();
}
function initializeFromAutosave() {
  const project = currentProject();
  if (project) initialize(project);
}

$("addVideoTrack")?.addEventListener("click", () => addTrack("video"));
$("addAudioTrack")?.addEventListener("click", () => addTrack("audio"));
$("addTextTrack")?.addEventListener("click", () => addTrack("text"));
$("splitAtPlayhead")?.addEventListener("click", splitSelected);
$("rippleDeleteSelected")?.addEventListener("click", rippleDeleteSelected);
$("linkSelectedClips")?.addEventListener("click", linkSelectedClips);
$("unlinkSelectedClips")?.addEventListener("click", unlinkSelectedClips);
$("undoEdit")?.addEventListener("click", undo);
$("redoEdit")?.addEventListener("click", redo);
$("zoomIn")?.addEventListener("click", () => setZoom(zoom + 25));
$("toggleSnapping")?.addEventListener("click", () => { snappingEnabled = !snappingEnabled; updateSnappingButton(); });
["audioGain","audioFadeIn","audioFadeOut"].forEach(id=>$(id)?.addEventListener("input",()=>{
 const suffix=id==="audioGain"?"%":" s",output=id==="audioGain"?$("audioGainOut"):id==="audioFadeIn"?$("audioFadeInOut"):$("audioFadeOutOut");
 if(output)output.textContent=(id==="audioGain"?$(id).value:Number($(id).value).toFixed(1))+suffix;commitAudioSettings();
}));
$("audioAutomationGain")?.addEventListener("input",()=>{$("audioAutomationGainOut").textContent=$("audioAutomationGain").value+"%";});
$("audioAutomationPan")?.addEventListener("input",()=>{const p=Number($("audioAutomationPan").value);$("audioAutomationPanOut").textContent=p===0?"Centro":p<0?"Izquierda "+Math.abs(p)+"%":"Derecha "+p+"%";});
$("addAudioKeyframe")?.addEventListener("click",setAutomationKeyframe);
$("toggleAudioBezier")?.addEventListener("click",toggleAudioBezier);
$("removeAudioKeyframe")?.addEventListener("click",removeAutomationKeyframe);
document.addEventListener("vanguard:timeline-frame",()=>{if(selectedAudioClip())updateAudioAutomationInspector();});
$("audioTrackMute")?.addEventListener("click",()=>{const t=selectedAudioTrack();if(t)commitAudioTrackSettings({muted:t.muted!==true});});
$("audioTrackSolo")?.addEventListener("click",()=>{const t=selectedAudioTrack();if(t)commitAudioTrackSettings({solo:t.solo!==true});});
$("audioTrackGain")?.addEventListener("input",()=>{$("audioTrackGainOut").textContent=$("audioTrackGain").value+"%";commitAudioTrackSettings({gain:Number($("audioTrackGain").value)/100});});
$("audioTrackPan")?.addEventListener("input",()=>{const pan=Number($("audioTrackPan").value);$("audioTrackPanOut").textContent=pan===0?"Centro":pan<0?"Izquierda "+Math.abs(pan)+"%":"Derecha "+pan+"%";commitAudioTrackSettings({pan:pan/100});});
document.addEventListener("vanguard:audio-meter",event=>{const levels=event.detail?.levels||{};for(const [id,level] of Object.entries(levels)){const meter=tracksHost?.querySelector('[data-track-meter="'+id+'"] span');if(meter)meter.style.width=(Math.max(0,Math.min(1,level.peak))*100)+"%";}});
$("zoomOut")?.addEventListener("click", () => setZoom(zoom - 25));
video?.addEventListener("timeupdate", () => {
  const playhead = tracksHost?.querySelector(".vcut-playhead");
  if (playhead) playhead.style.left = ((video.currentTime || 0) * pxPerSecond()) + "px";
});
document.addEventListener("keydown", event => {
  const target = event.target;
  if (target && /INPUT|TEXTAREA|SELECT/.test(target.tagName)) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "b") {
    event.preventDefault();
    splitSelected();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
    event.preventDefault();
    event.shiftKey ? redo() : undo();
  } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "y") {
    event.preventDefault();
    redo();
  } else if ((event.key === "Delete" || event.key === "Backspace") && selected && history) {
    event.preventDefault();
    rippleDeleteSelected();
  }
});

document.addEventListener("vanguard:autosave-ready", initializeFromAutosave);
document.addEventListener("vanguard:media-ready", initializeFromAutosave);
document.addEventListener("vanguard:project-loaded", event => initialize(event.detail?.project || currentProject()));
if (globalThis.vanguardAutosave) initializeFromAutosave();
if (video?.readyState >= 1) initializeFromAutosave();

function showPlayhead() {
  const playhead = tracksHost?.querySelector(".vcut-playhead");
  if (playhead && history) playhead.style.left = currentPlayheadFrame() / frameRate() * pxPerSecond() + "px";
}
document.addEventListener("vanguard:timeline-frame", showPlayhead);
// Tapping the ruler or a track moves the playhead there, so Split acts where you tapped.
tracksHost?.addEventListener("click", event => {
  const ruler = $("ruler");
  if (!history || !ruler || event.target.closest("button, input, select")) return;
  const seconds = Math.max(0, (event.clientX - ruler.getBoundingClientRect().left) / pxPerSecond());
  const frame = Math.round(seconds * frameRate());
  globalThis.vanguardTimelineFrame = frame;
  showPlayhead();
  document.dispatchEvent(new CustomEvent("vanguard:timeline-seek", { detail: { frame } }));
}, true);

function companionsOf(item) {
  const nameOf = clip => history.state.project.media?.find(media => media.id === clip.mediaId)?.name ?? clip.mediaId;
  return allClips(history.state).filter(({ track, clip }) => clip.id !== item.clip.id && track.type !== "text" &&
    !track.locked && !item.clip.linkedGroupId && !clip.linkedGroupId && nameOf(clip) === nameOf(item.clip) &&
    clip.timelineStartFrame === item.clip.timelineStartFrame && Math.abs(clip.durationFrames - item.clip.durationFrames) <= 30); // decoded audio length differs slightly
}

const muteButton = Object.assign(document.createElement("button"), { type: "button", id: "muteSelectedClip", className: "secondary", textContent: "Silenciar clip" });
$("rippleDeleteSelected")?.after(muteButton);
muteButton.addEventListener("click", () => {
  const item = history && allClips(history.state).find(entry => entry.clip.id === selected?.clipId);
  if (!item) return notify("Selecciona primero un clip.");
  try {
    const muted = item.clip.muted !== true;
    history.execute({ type: "set-clip-muted", trackId: item.track.id, clipId: item.clip.id, muted });
    render();
    syncAutosave();
    document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
    notify(muted ? "Clip silenciado." : "Clip con sonido.");
  } catch (error) { notify(error.message); }
});

const queueButton = Object.assign(document.createElement("button"), { type: "button", id: "queueClip", className: "secondary", textContent: "Poner en cola" });
muteButton.after(queueButton);
queueButton.addEventListener("click", () => {
  const items = history ? allClips(history.state) : [];
  const item = items.find(entry => entry.clip.id === selected?.clipId);
  if (!item) return notify("Selecciona el clip que quieres poner al final.");
  const target = history.state.project.sequences[0].tracks.find(track => track.type === item.track.type);
  const end = Math.max(0, ...target.clips.filter(clip => clip.id !== item.clip.id).map(clip => clip.timelineStartFrame + clip.durationFrames));
  execute({ type: target.id === item.track.id ? "move-clip" : "move-clip-to-track", trackId: item.track.id, targetTrackId: target.id, clipId: item.clip.id, timelineStartFrame: end });
  document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
});
// Mouse wheel moves along the timeline, and dragging an empty area pans it.
const scroller = tracksHost?.closest(".timeline");
scroller?.addEventListener("wheel", event => {
  if (event.ctrlKey || scroller.scrollWidth <= scroller.clientWidth) return;
  event.preventDefault(); scroller.scrollLeft += event.deltaY + event.deltaX;
}, { passive: false });
let pan = null;
scroller?.addEventListener("pointerdown", event => {
  if (event.button === 0 && !event.target.closest("button, .vcut-clip, input")) pan = { x: event.clientX, left: scroller.scrollLeft };
});
window.addEventListener("pointermove", event => { if (pan) scroller.scrollLeft = pan.left - (event.clientX - pan.x); });
window.addEventListener("pointerup", () => { pan = null; });
// Replace one file's clips with the chosen ranges (seconds of the source), placed back to back. Undo restores it.
globalThis.vanguardKeepRanges = (name, ranges) => {
  if (!history) throw new Error("El proyecto aún no está listo.");
  const rate = frameRate();
  const mine = allClips(history.state).filter(({ track, clip }) => track.type !== "text" &&
    history.state.project.media.find(media => media.id === clip.mediaId)?.name === name);
  if (!mine.length) throw new Error("Ese vídeo no está en la línea de tiempo.");
  const commands = mine.map(({ track, clip }) => ({ type: "delete-clip", trackId: track.id, clipId: clip.id }));
  for (const track of new Set(mine.map(item => item.track))) {
    const base = mine.find(item => item.track === track).clip;
    let start = Math.min(...mine.filter(item => item.track === track).map(item => item.clip.timelineStartFrame));
    for (const range of ranges) {
      const sourceInFrame = Math.round(range.start * rate), durationFrames = Math.max(1, Math.round((range.end - range.start) * rate));
      const { linkedGroupId, timeRemap, ...rest } = base;
      commands.push({ type: "insert-clip", trackId: track.id, clip: { ...rest, id: makeId("clip"), sourceInFrame, durationFrames, timelineStartFrame: start } });
      start += durationFrames;
    }
  }
  execute({ type: "batch", commands });
  document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
};
// Drag the ruler or the playhead handle to move through the video.
let scrubbing = false;
const scrub = event => {
  const ruler = $("ruler");
  const frame = Math.round(Math.max(0, (event.clientX - ruler.getBoundingClientRect().left) / pxPerSecond()) * frameRate());
  globalThis.vanguardTimelineFrame = frame;
  showPlayhead();
  document.dispatchEvent(new CustomEvent("vanguard:timeline-seek", { detail: { frame } }));
};
tracksHost?.addEventListener("pointerdown", event => {
  if (!history || !event.target.closest("#ruler, .vcut-playhead")) return;
  event.preventDefault(); event.stopPropagation();
  scrubbing = true; scrub(event);
}, true);
window.addEventListener("pointermove", event => { if (scrubbing) scrub(event); });
window.addEventListener("pointerup", () => { scrubbing = false; });
// Track height and waveform size.
for (const [label, variable, options] of [["Altura", "--lane", [["Corto", "34px"], ["Normal", "44px"], ["Alto", "72px"]]], ["Onda", "--wave", [["30 %", ".3"], ["60 %", ".6"], ["100 %", "1"]]]]) {
  const select = document.createElement("select");
  select.className = "secondary";
  select.setAttribute("aria-label", label);
  for (const [text, value] of options) select.append(new Option(`${label}: ${text}`, value));
  select.value = variable === "--lane" ? "44px" : "1";
  select.onchange = () => document.documentElement.style.setProperty(variable, select.value);
  queueButton.after(select);
}

const joinButton = Object.assign(document.createElement("button"), { type: "button", id: "joinClips", className: "secondary", textContent: "Juntar clips" });
queueButton.after(joinButton);
joinButton.addEventListener("click", () => {
  const videoTracks = history?.state.project.sequences[0].tracks.filter(track => track.type === "video") || [];
  const target = videoTracks[0];
  const clips = videoTracks.flatMap(track => track.clips.map(clip => ({ track, clip })))
    .sort((a, b) => a.clip.timelineStartFrame - b.clip.timelineStartFrame);
  if (!clips.length) return notify("No hay clips de vídeo.");
  const commands = [];
  const starts = packedStarts(clips.map(entry => entry.clip));
  let later = false;
  for (const [index, item] of clips.entries()) {
    const { track, clip } = item;
    const start = starts[index];
    if (clip.timelineStartFrame !== start || track !== target) {
      later ||= start > clip.timelineStartFrame;
      commands.push({ type: track === target ? "move-clip" : "move-clip-to-track", trackId: track.id, targetTrackId: target.id, clipId: clip.id, timelineStartFrame: start });
      // Audio taken from the same file travels with its video.
      for (const other of companionsOf(item).filter(entry => entry.track.type === "audio")) {
        commands.push({ type: "move-clip", trackId: other.track.id, clipId: other.clip.id, timelineStartFrame: start });
      }
    }
  }
  if (!commands.length) return notify("Los clips ya están juntos.");
  // When clips move right, start with the last one so they never overlap on the way.
  if (later) commands.reverse();
  execute({ type: "batch", commands });
  document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
  notify("Clips unidos.");
});
globalThis.vanguardTimelineClips = () => [...(history?.state.project.sequences[0].tracks.find(track => track.type === "video" && track.clips.length)?.clips || [])].sort((a, b) => a.timelineStartFrame - b.timelineStartFrame);

// Magnetic main track: when clips are added, removed or dropped, close the gaps between them.
let videoClipIds = "";
const closeGaps = () => {
  const clips = history?.state.project.sequences[0].tracks.filter(track => track.type === "video").flatMap(track => track.clips) || [];
  const sorted = [...clips].sort((a, b) => a.timelineStartFrame - b.timelineStartFrame);
  const starts = packedStarts(sorted);
  const gap = sorted.some((clip, index) => clip.timelineStartFrame !== starts[index]);
  if (gap) joinButton.click();
};
setInterval(() => {
  const ids = history?.state.project.sequences[0].tracks.filter(track => track.type === "video").flatMap(track => track.clips.map(clip => clip.id)).join() || "";
  if (ids === videoClipIds) return;
  videoClipIds = ids;
  closeGaps();
}, 500);
tracksHost?.addEventListener("drop", () => setTimeout(closeGaps, 100));
globalThis.vanguardSelectedClip = () => history && allClips(history.state).find(entry => entry.track.type === "video" && entry.clip.id === selected?.clipId)?.clip;
globalThis.vanguardPlaceClips = () => joinButton.click();
// Imported music and voices move with the rest when an image makes room. The videos' own sound follows its video.
globalThis.vanguardShiftAudio = (from, delta) => {
  if (!history || !delta) return;
  const media = new Map((history.state.project.media || []).map(item => [item.id, String(item.mimeType || "")]));
  const commands = history.state.project.sequences[0].tracks
    .filter(track => track.type === "audio" && !track.locked)
    .flatMap(track => rippleClips(track.clips, from, delta, clip => media.get(clip.mediaId)?.startsWith("audio/"))
      .map(move => ({ type: "move-clip", trackId: track.id, ...move })));
  if (!commands.length) return;
  execute({ type: "batch", commands });
  document.dispatchEvent(new CustomEvent("vanguard:timeline-changed", { detail: { project: history.state.project } }));
};
function packedStarts(clips) {
  const reserved = [...(globalThis.vanguardReserved?.() || [])].sort((a, b) => a[0] - b[0]);
  let start = 0;
  return clips.map(clip => {
    for (const [from, to] of reserved) if (from < start + clip.durationFrames && to > start) start = to;
    const placed = start;
    start += clip.durationFrames;
    return placed;
  });
}
