import { detectBeats, beatFrames } from "../core/beats.mjs";
import { mediaStore } from "./media-autosave.mjs";

/* Marks on the timeline at the rhythm of the music on the audio tracks. */
const $ = id => document.getElementById(id);
const make = (tag, props = {}) => Object.assign(document.createElement(tag), props);
const STORAGE = "vc-beats";
let beats = {};
try { beats = JSON.parse(localStorage.getItem(STORAGE)) || {}; } catch { /* kept for this session */ }
const remember = () => { try { localStorage.setItem(STORAGE, JSON.stringify(beats)); } catch { /* kept for this session */ } };
function toast(text) { const el = $("toast"); if (el) { el.textContent = text; el.classList.add("show"); setTimeout(() => el.classList.remove("show"), 5000); } }

const audioClips = () => (window.vanguardAutosave?.getProjectSnapshot?.()?.sequences?.[0]?.tracks || [])
  .filter(track => track.type === "audio" && track.enabled !== false).flatMap(track => track.clips);

window.vanguardBeats = {
  get: ids => Object.fromEntries(ids.filter(id => beats[id]).map(id => [id, beats[id]])),
  set: saved => { Object.assign(beats, saved); remember(); },
};

const button = make("button", { type: "button", className: "secondary", id: "markBeats", textContent: "♪ Marcar ritmo" });
const every = make("select", { className: "secondary", id: "beatEvery", title: "Cuántas marcas mostrar" });
for (const [value, text] of [[1, "Cada golpe"], [2, "Cada 2 golpes"], [4, "Cada 4 golpes"]]) every.append(new Option(text, value));
const clear = make("button", { type: "button", className: "secondary", id: "clearBeats", textContent: "Quitar marcas" });
document.querySelector(".timeline-actions")?.append(button, every, clear);

button.onclick = async () => {
  const clips = audioClips();
  if (!clips.length) return toast("Primero importa una música: las marcas salen de las pistas de audio.");
  button.disabled = true;
  button.textContent = "Escuchando…";
  const context = new AudioContext({ sampleRate: 22050 });
  let total = 0;
  try {
    for (const id of new Set(clips.map(clip => clip.mediaId))) {
      const blob = window.vanguardAutosave.mediaRegistry.resolve(id)?.blob || (await mediaStore.get(id))?.blob;
      if (!blob) continue;
      const sound = await context.decodeAudioData(await blob.arrayBuffer());
      const mono = new Float32Array(sound.length);
      for (let channel = 0; channel < sound.numberOfChannels; channel++) {
        sound.getChannelData(channel).forEach((value, i) => { mono[i] += value / sound.numberOfChannels; });
      }
      beats[id] = detectBeats(mono, sound.sampleRate);
      total += beats[id].length;
    }
    remember();
    toast(total ? total + " marcas de ritmo. Toca una para llevar el cursor y pulsa Dividir." : "No se encontró un ritmo claro.");
  } catch (error) {
    toast("No se pudo leer la música: " + error.message);
  } finally {
    await context.close();
    button.disabled = false;
    button.textContent = "♪ Marcar ritmo";
  }
};
clear.onclick = () => {
  for (const clip of audioClips()) delete beats[clip.mediaId];
  remember();
};

const layer = make("div", { className: "vcut-beats" });
layer.style.cssText = "position:absolute;left:0;top:0;bottom:0;width:0;z-index:2;pointer-events:none";
let drawn = "";
setInterval(() => {
  const host = $("timelineTracks");
  if (!host) return;
  const fps = window.vanguardFps || 30, scale = 0.7 * (parseFloat($("zoomLabel")?.textContent) || 100);
  const frames = beatFrames(audioClips(), beats, fps, Number(every.value));
  const key = scale + ":" + frames.join();
  if (!layer.isConnected) host.append(layer);
  if (key === drawn) return;
  drawn = key;
  layer.replaceChildren(...frames.map(frame => {
    const mark = make("button", { type: "button", className: "vcut-beat", title: "Ritmo" });
    mark.style.cssText = `position:absolute;left:${frame / fps * scale - 4}px;top:20px;width:8px;height:8px;padding:0;transform:rotate(45deg);background:#ffd23f;pointer-events:auto;cursor:pointer`;
    const line = make("i");
    line.style.cssText = `position:absolute;left:${frame / fps * scale}px;top:28px;bottom:0;width:1px;background:#ffd23f55`;
    mark.onclick = event => {
      event.stopPropagation();
      window.vanguardTimelineFrame = frame;
      document.dispatchEvent(new CustomEvent("vanguard:timeline-seek", { detail: { frame } }));
      document.dispatchEvent(new CustomEvent("vanguard:timeline-frame", { detail: { frame } }));
    };
    const group = document.createDocumentFragment();
    group.append(line, mark);
    return group;
  }));
}, 200);
