import { rippleItems } from "./src/core/ripple.mjs";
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

// Images are timed blocks: at the start, at the cursor or at the end. Full screen ones make room in the video.
const images = [], list = make("div", { className: "s-grid" }), row = make("div", { className: "c-track x-images" });
const stage = make("div", { className: "f-stage" });
$("videoFrame").append(stage);
const pixels = () => 0.7 * (parseFloat($("zoomLabel")?.textContent) || 100);
window.vanguardReserved = () => images.filter(item => !item.small).map(item => [Math.round(item.start * rate()), Math.round(item.end * rate())]);
window.vanguardExtraEnd = () => Math.max(0, ...images.map(item => item.end));
const videoEnd = () => Math.max(0, ...(window.vanguardTimelineClips?.() || []).map(clip => (clip.timelineStartFrame + clip.durationFrames) / rate()));
const reflow = () => window.vanguardPlaceClips?.();
// A full-screen image takes time of its own: the other images, music, texts, stickers and subtitles move with it.
function ripple(from, delta, except) {
  if (!delta) return;
  rippleItems(images, from, delta, except);
  window.vanguardShiftAudio?.(Math.round(from * rate()), Math.round(delta * rate()));
  for (const shift of window.vanguardRippleHooks || []) shift(from, delta);
}
function drag(element, move, done) {
  element.onpointerdown = event => { event.preventDefault(); event.stopPropagation(); element.setPointerCapture(event.pointerId); element.from = event.clientX; };
  element.onpointermove = event => { if (element.hasPointerCapture(event.pointerId)) { event.stopPropagation(); move(event); element.from = event.clientX; } };
  element.onpointerup = done;
}
// The imported pictures are kept in the browser database, so they survive closing the app.
const database = () => new Promise((resolve, reject) => {
  const request = indexedDB.open("vanguard-cut-images", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("files");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function files(mode, run) {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("files", mode);
      const request = run(transaction.objectStore("files"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally { db.close(); }
}
const library = [];
function remove(item) {
  const index = images.indexOf(item);
  if (index >= 0) images.splice(index, 1);
  item.view.remove(); item.block.remove();
}
function addThumbnail(key, name, blob) {
  const source = make("img", { src: URL.createObjectURL(blob), alt: name });
  source.dataset.key = key;
  const add = (textContent, where) => make("button", { type: "button", textContent, onclick: () => place(source, where()) });
  library.push({ key, name, source });
  list.append(make("div", { className: "f-image" }, source, add("Al inicio", () => 0), add("En el cursor", now), add("Al final", videoEnd)));
  return source;
}
function place(source, at) {
  // Cut the video under the cursor first, so the image goes between the two halves.
  if (at > 0 && at < videoEnd()) document.getElementById("splitAtPlayhead").click();
  // A new full-screen image waits for any other one to finish instead of covering it.
  for (const other of [...images].filter(entry => !entry.small).sort((a, b) => a.start - b.start)) if (at < other.end && at + 3 > other.start) at = other.end;
  ripple(at, 3);
  create(source, { start: at, end: at + 3 });
  setTimeout(reflow, 700);
}
// Builds the block and the picture; restoring uses it directly so the video is not cut again.
function create(source, saved) {
  const item = { small: false, x: 0.5, y: 0.5, size: 0.4, ...saved, source };
  item.view = make("img", { src: source.src, draggable: false });
  const head = make("i"), edge = make("i", { className: "end" }), label = make("span", { textContent: "🖼 " + source.alt });
  item.block = make("button", { type: "button", className: "t-block f-block", title: "Arrastra para mover. Doble clic: pantalla completa o pequeña" }, head, label, edge,
    make("b", { textContent: "✕", onpointerdown: event => { event.stopPropagation(); remove(item); if (!item.small) ripple(item.end, item.start - item.end); reflow(); } }));
  const step = event => (event.clientX - (event.target.from ?? event.clientX)) / pixels();
  drag(item.block, event => { const moved = Math.max(-item.start, (event.clientX - item.block.from) / pixels()); item.start += moved; item.end += moved; }, reflow);
  drag(head, event => { item.start = Math.max(0, Math.min(item.end - 0.3, item.start + step(event))); }, reflow);
  // Stretching the end makes or closes room when the handle is released.
  let before = null;
  drag(edge, event => { before ??= item.end; item.end = Math.max(item.start + 0.3, item.end + step(event)); }, () => {
    if (before !== null && !item.small) ripple(before, item.end - before, item);
    before = null; reflow();
  });
  item.block.ondblclick = () => {
    item.small = !item.small;
    const length = item.end - item.start;
    ripple(item.small ? item.end : item.start, item.small ? -length : length, item);
    reflow();
  };
  drag(item.view, event => {
    const box = stage.getBoundingClientRect();
    item.x = (event.clientX - box.left) / box.width; item.y = (event.clientY - box.top) / box.height;
  });
  item.view.onwheel = event => { event.preventDefault(); item.size = Math.max(0.1, Math.min(1.5, item.size - Math.sign(event.deltaY) * 0.05)); };
  images.push(item); row.append(item.block); stage.append(item.view);
}
let restoring = 0;
(window.vanguardLayerStores ||= []).push({
  name: "images",
  file: key => files("readonly", store => store.get(key)),
  putFile: (key, blob) => files("readwrite", store => store.put(blob, key)),
  get: () => ({
    library: library.map(({ key, name }) => ({ key, name })),
    placed: images.map(({ source, start, end, small, x, y, size }) => ({ key: source.dataset.key, start, end, small, x, y, size })),
  }),
  async set(data) {
    const turn = ++restoring;
    [...images].forEach(remove); library.length = 0; list.replaceChildren();
    const found = await Promise.all((data?.library || []).map(async entry => ({ ...entry, blob: await files("readonly", store => store.get(entry.key)) })));
    if (turn !== restoring) return;
    for (const { key, name, blob } of found) if (blob) addThumbnail(key, name, blob);
    for (const { key, ...saved } of data?.placed || []) {
      const entry = library.find(item => item.key === key);
      if (!entry) continue;
      await entry.source.decode().catch(() => {});
      if (turn !== restoring) return;
      create(entry.source, saved);
    }
    // Clips that arrived first may have taken the place of a full-screen image: make room again.
    if (images.some(item => !item.small) && window.vanguardTimelineClips?.().length) reflow();
  },
});
const input = make("input", { type: "file", accept: "image/*", multiple: true, hidden: true, id: "imageInput" });
input.onchange = () => {
  for (const file of input.files) {
    const key = crypto.randomUUID();
    addThumbnail(key, file.name, file);
    files("readwrite", store => store.put(file, key)).catch(error => console.warn("No se pudo guardar la imagen", error));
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
  make("button", { type: "button", className: "d-import", textContent: "Guardar este fotograma como carátula (PNG)", onclick: savePicture }), list);
const layers = window.vanguardDrawLayers;
window.vanguardDrawLayers = (context, width, height, time) => {
  for (const item of images.filter(entry => time >= entry.start && time < entry.end)) {
    const { naturalWidth: w, naturalHeight: h } = item.source;
    const scale = item.small ? (width * item.size) / w : Math.min(width / w, height / h);
    if (!item.small) { context.fillStyle = "#000"; context.fillRect(0, 0, width, height); }
    context.drawImage(item.source, (item.small ? item.x : 0.5) * width - (w * scale) / 2, (item.small ? item.y : 0.5) * height - (h * scale) / 2, w * scale, h * scale);
  }
  layers?.(context, width, height, time);
};
setInterval(() => {
  const tracks = $("timelineTracks");
  if (images.length && tracks && !row.isConnected) tracks.append(row);
  row.style.height = images.length * 30 + "px";
  for (const [index, item] of images.entries()) {
    item.view.hidden = !(now() >= item.start && now() < item.end);
    item.view.className = item.small ? "small" : "";
    item.view.style.cssText = item.small ? `left:${item.x * 100}%;top:${item.y * 100}%;width:${item.size * 100}%` : "";
    Object.assign(item.block.style, { top: index * 30 + "px", left: item.start * pixels() + "px", width: (item.end - item.start) * pixels() + "px" });
  }
}, 80);

// Soft entry and exit for the selected video clip: sound, and optionally picture.
const effects = read("vc-clip-fades", {});
window.vanguardFades = {
  get: ids => Object.fromEntries(ids.filter(id => effects[id]).map(id => [id, effects[id]])),
  set: saved => { Object.assign(effects, saved); write("vc-clip-fades", effects); },
};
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
  const at = (window.vanguardTimelineClips?.() || []).find(item => time * rate() >= item.timelineStartFrame && time * rate() < item.timelineStartFrame + item.durationFrames);
  shade.style.opacity = at ? 1 - window.vanguardFade(at.id, time - at.timelineStartFrame / rate(), at.durationFrames / rate()).image : 0;
}, 60);
