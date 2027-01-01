import { fadeLevel } from "./src/core/fade.mjs";

/* Transition favourites, images and covers, and soft entry/exit for each video clip. */
const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* kept for this session */ } };
const rate = () => window.vanguardFps || 30;
const now = () => (window.vanguardTimelineFrame ?? 0) / rate();

// Favourites: a heart on every transition, and a filter.
const grid = document.querySelector("#panel-transitions .a-grid");
if (grid) {
  const favorites = new Set(read("vc-favorite-transitions", []));
  let only = false;
  const apply = () => [...grid.children].forEach(item => { item.hidden = only && !favorites.has(item.dataset.name); });
  for (const button of [...grid.children]) {
    const name = button.textContent;
    const cell = make("div", { className: "f-cell" });
    cell.dataset.name = name;
    const heart = make("button", { type: "button", className: "f-heart", title: "Favorito" });
    const paint = () => { heart.textContent = favorites.has(name) ? "♥" : "♡"; };
    heart.onclick = () => { favorites.has(name) ? favorites.delete(name) : favorites.add(name); write("vc-favorite-transitions", [...favorites]); paint(); apply(); };
    paint();
    button.replaceWith(cell);
    cell.append(button, heart);
  }
  const filter = make("button", { type: "button", className: "d-import", textContent: "♥ Ver favoritos" });
  filter.onclick = () => { only = !only; filter.textContent = only ? "Ver todas" : "♥ Ver favoritos"; apply(); };
  grid.before(filter);
  // The search box works on the cells.
  const search = document.querySelector("#panel-transitions .c-editor");
  search.oninput = () => [...grid.children].forEach(item => { item.hidden = !item.dataset.name.toLowerCase().includes(search.value.toLowerCase()) || (only && !favorites.has(item.dataset.name)); });
}

// The cover takes the first seconds and everything else moves to the right.
const placeCover = () => {
  const frames = cover ? Math.round(Number(seconds.value) * rate()) : 0;
  const moved = (frames - (window.vanguardCoverFrames || 0)) / rate();
  window.vanguardCoverFrames = frames;
  if (!moved) return;
  window.vanguardPlaceClips?.();
  window.vanguardShiftCaptions?.(moved);
};

// Images: a cover at the start, or a picture on top that can be moved and resized.
let cover = null;
const coverView = make("img", { className: "f-cover", hidden: true });
$("videoFrame").append(coverView);
const seconds = make("input", { type: "number", min: 0.5, max: 30, step: 0.5, value: 2 });
const list = make("div", { className: "s-grid" });
const input = make("input", { type: "file", accept: "image/*", multiple: true, hidden: true, id: "imageInput" });
input.onchange = () => {
  for (const file of input.files) {
    const url = URL.createObjectURL(file);
    const image = make("img", { src: url });
    list.append(make("div", { className: "f-image" }, image,
      make("button", { type: "button", textContent: "Carátula", onclick: () => { cover = image; coverView.src = url; placeCover(); } }),
      make("button", { type: "button", textContent: "Encima", onclick: () => window.vanguardAddSticker?.(url) })));
  }
  input.value = "";
};
function savePicture() {
  const video = document.querySelector("#videoFrame.vc-smooth #video") || document.querySelector("#videoFrame canvas:not(.x-gl)") || $("video");
  const width = video.videoWidth || video.width, height = video.videoHeight || video.height;
  if (!width) return;
  const canvas = make("canvas", { width, height });
  const context = canvas.getContext("2d");
  context.drawImage(video, 0, 0, width, height);
  window.vanguardDrawLayers?.(context, width, height, now());
  make("a", { href: canvas.toDataURL("image/png"), download: "caratula.png" }).click();
}
$("panel-media").append(make("h4", { textContent: "Imágenes y carátulas" }),
  make("button", { type: "button", className: "d-import", textContent: "＋ Importar imágenes", onclick: () => input.click() }), input,
  make("label", { className: "f-row" }, "Segundos de carátula", seconds),
  make("button", { type: "button", className: "d-import", textContent: "Quitar carátula", onclick: () => { cover = null; placeCover(); } }),
  make("button", { type: "button", className: "d-import", textContent: "Guardar este fotograma como carátula (PNG)", onclick: savePicture }), list);
seconds.onchange = placeCover;
const layers = window.vanguardDrawLayers;
window.vanguardDrawLayers = (context, width, height, time) => {
  if (cover && time < Number(seconds.value)) {
    const scale = Math.max(width / cover.naturalWidth, height / cover.naturalHeight);
    context.drawImage(cover, (width - cover.naturalWidth * scale) / 2, (height - cover.naturalHeight * scale) / 2, cover.naturalWidth * scale, cover.naturalHeight * scale);
  }
  layers?.(context, width, height, time);
};

// Soft entry and exit for the selected video clip: sound, and optionally picture.
const effects = read("vc-clip-fades", {});
window.vanguardFade = (clipId, at, duration) => {
  const fx = effects[clipId];
  if (!fx) return { audio: 1, image: 1 };
  const level = fadeLevel(fx, at, duration);
  return { audio: level * fx.volume, image: fx.picture ? level : 1 };
};
const fields = {
  fadeIn: make("input", { type: "range", min: 0, max: 5, step: 0.1, value: 0 }),
  fadeOut: make("input", { type: "range", min: 0, max: 5, step: 0.1, value: 0 }),
  volume: make("input", { type: "range", min: 0, max: 2, step: 0.05, value: 1 }),
  curve: make("select", {}, ...[["smooth", "Suave"], ["linear", "Lineal"], ["slow", "Lenta"]].map(([value, textContent]) => make("option", { value, textContent }))),
  picture: make("input", { type: "checkbox" }),
};
const selectedClip = () => window.vanguardSelectedClip?.();
const info = make("p", { className: "c-status", textContent: "Selecciona un clip de vídeo." });
const values = () => ({ fadeIn: Number(fields.fadeIn.value), fadeOut: Number(fields.fadeOut.value), volume: Number(fields.volume.value), curve: fields.curve.value, picture: fields.picture.checked });
const show = fx => { for (const [key, field] of Object.entries(fields)) field[field.type === "checkbox" ? "checked" : "value"] = fx[key]; };
const store = ids => { for (const id of ids) effects[id] = values(); write("vc-clip-fades", effects); };
for (const field of Object.values(fields)) field.oninput = () => { const clip = selectedClip(); if (clip) store([clip.id]); else info.textContent = "Selecciona primero un clip de vídeo."; };
const preset = (textContent, fx) => make("button", { type: "button", textContent, onclick: () => { show({ ...values(), ...fx }); fields.fadeIn.oninput(); } });
const label = (text, field) => make("label", { className: "f-row" }, text, field);
const panel = make("div", { className: "f-fades" }, make("h4", { textContent: "Entrada y salida del clip" }), info,
  make("div", { className: "c-choices" }, preset("Entrada suave", { fadeIn: 1 }), preset("Salida suave", { fadeOut: 1 }), preset("Ambas", { fadeIn: 1, fadeOut: 1 }), preset("Quitar", { fadeIn: 0, fadeOut: 0, volume: 1, picture: false })),
  label("Entrada (s)", fields.fadeIn), label("Salida (s)", fields.fadeOut), label("Volumen", fields.volume), label("Curva", fields.curve), label("También la imagen", fields.picture),
  make("button", { type: "button", className: "d-import", textContent: "Aplicar a todos los clips", onclick: () => store((window.vanguardTimelineClips?.() || []).map(clip => clip.id)) }));
(document.querySelector(".d-details") || $("panel-media")).prepend(panel);

let shownId = null;
const shade = make("div", { className: "f-shade" });
$("videoFrame").append(shade);
setInterval(() => {
  const clip = selectedClip();
  if ((clip?.id ?? null) !== shownId) {
    shownId = clip?.id ?? null;
    show(effects[shownId] || { fadeIn: 0, fadeOut: 0, volume: 1, curve: "smooth", picture: false });
    info.textContent = clip ? "Se aplica al clip seleccionado." : "Selecciona un clip de vídeo.";
  }
  const time = now();
  coverView.hidden = !(cover && time < Number(seconds.value));
  const at = (window.vanguardTimelineClips?.() || []).find(item => time * rate() >= item.timelineStartFrame && time * rate() < item.timelineStartFrame + item.durationFrames);
  shade.style.opacity = at ? 1 - window.vanguardFade(at.id, time - at.timelineStartFrame / rate(), at.durationFrames / rate()).image : 0;
}, 60);
