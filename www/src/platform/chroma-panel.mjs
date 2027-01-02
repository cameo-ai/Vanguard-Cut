import { keyPixels, inheritFromSplit } from "../core/chroma-key.mjs";

/* Green screen for each video clip, used by the preview and the exporter. */
const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
const STORAGE = "vc-clip-chroma";
const defaults = { on: false, color: "#00b140", tolerance: 40, softness: 30, background: "tracks", fill: "#101828", image: "" };
let settings = {};
try { settings = JSON.parse(localStorage.getItem(STORAGE)) || {}; } catch { /* kept for this session */ }
const remember = () => { try { localStorage.setItem(STORAGE, JSON.stringify(settings)); } catch { toast("No hay espacio para guardar el fondo; se mantiene hasta cerrar la app."); } };
function toast(text) { const el = $("toast"); if (el) { el.textContent = text; el.classList.add("show"); setTimeout(() => el.classList.remove("show"), 5000); } }

let picking = false;
const work = document.createElement("canvas"), pen = work.getContext("2d", { willReadFrequently: true });
const pictures = new Map();
function picture(url) {
  if (!pictures.has(url)) { const img = new Image(); img.onload = redraw; img.src = url; pictures.set(url, img); }
  return pictures.get(url);
}
const active = clipId => !picking && Boolean(settings[clipId]?.on);

window.vanguardChroma = {
  /** Draws the keyed clip into the box; returns false when the clip has no green screen. */
  draw(context, source, clipId, x, y, width, height) {
    if (!active(clipId) || width < 1 || height < 1) return false;
    const s = settings[clipId];
    const scale = Math.min(1, 1280 / width);
    work.width = Math.max(1, Math.round(width * scale));
    work.height = Math.max(1, Math.round(height * scale));
    pen.drawImage(source, 0, 0, work.width, work.height);
    const pixels = pen.getImageData(0, 0, work.width, work.height);
    keyPixels(pixels.data, s);
    pen.putImageData(pixels, 0, 0);
    if (s.background === "color") {
      context.fillStyle = s.fill;
      context.fillRect(x, y, width, height);
    } else if (s.background === "image" && s.image) {
      const img = picture(s.image);
      if (img.complete && img.naturalWidth) {
        // Cover the whole video box without deforming the picture.
        const cover = Math.max(width / img.naturalWidth, height / img.naturalHeight);
        const w = width / cover, h = height / cover;
        context.drawImage(img, (img.naturalWidth - w) / 2, (img.naturalHeight - h) / 2, w, h, x, y, width, height);
      }
    }
    context.drawImage(work, x, y, width, height);
    return true;
  },
  activeAt(project, frame) {
    return Boolean(project?.sequences?.[0]?.tracks.some(track => track.type === "video" &&
      track.clips.some(clip => frame >= clip.timelineStartFrame && frame < clip.timelineStartFrame + clip.durationFrames && active(clip.id))));
  },
  get: ids => Object.fromEntries(ids.filter(id => settings[id]).map(id => [id, settings[id]])),
  set: saved => { Object.assign(settings, saved); remember(); redraw(); },
};

function redraw() {
  const frame = window.vanguardTimelineFrame ?? 0;
  document.dispatchEvent(new CustomEvent("vanguard:timeline-seek", { detail: { frame } }));
}

const info = make("p", { className: "c-status", textContent: "Selecciona un clip de vídeo." });
const fields = {
  on: make("input", { type: "checkbox" }),
  color: make("input", { type: "color", value: defaults.color }),
  tolerance: make("input", { type: "range", min: 5, max: 120, step: 1, value: defaults.tolerance }),
  softness: make("input", { type: "range", min: 1, max: 80, step: 1, value: defaults.softness }),
  background: make("select", {}, ...[["tracks", "Negro u otra pista de vídeo"], ["color", "Un color"], ["image", "Una imagen"]].map(([value, textContent]) => make("option", { value, textContent }))),
  fill: make("input", { type: "color", value: defaults.fill }),
};
const clip = () => window.vanguardSelectedClip?.();
const current = id => ({ ...defaults, ...settings[id] });
const show = value => { for (const [key, field] of Object.entries(fields)) field[field.type === "checkbox" ? "checked" : "value"] = value[key]; };
function change(values) {
  const selected = clip();
  if (!selected) { info.textContent = "Selecciona primero un clip de vídeo."; show(defaults); return; }
  settings[selected.id] = { ...current(selected.id), ...values };
  show(settings[selected.id]);
  remember();
  redraw();
}
for (const [key, field] of Object.entries(fields)) field.oninput = () => change({ [key]: field.type === "checkbox" ? field.checked : field.type === "range" ? Number(field.value) : field.value });

const file = make("input", { type: "file", accept: "image/*", hidden: true, id: "chromaImage" });
file.onchange = async () => {
  const chosen = file.files[0];
  file.value = "";
  if (!chosen) return;
  const bitmap = await createImageBitmap(chosen);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = make("canvas", { width: Math.round(bitmap.width * scale), height: Math.round(bitmap.height * scale) });
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  change({ image: canvas.toDataURL("image/jpeg", 0.85), background: "image", on: true });
};

// Taking the colour: the original picture is shown again until the person clicks on the cloth.
const pick = make("button", { type: "button", className: "d-import", id: "chromaPick", textContent: "Tomar el color del vídeo" });
pick.onclick = () => {
  if (!clip()) { info.textContent = "Selecciona primero un clip de vídeo."; return; }
  picking = true;
  info.textContent = "Haz clic sobre el fondo en la vista previa.";
  redraw();
};
$("videoFrame")?.addEventListener("pointerdown", event => {
  if (!picking) return;
  event.preventDefault();
  event.stopPropagation();
  const canvas = document.querySelector("#videoFrame canvas.vcut-multipista-canvas");
  const box = canvas?.getBoundingClientRect();
  picking = false;
  if (box?.width) {
    const x = Math.floor((event.clientX - box.left) / box.width * canvas.width), y = Math.floor((event.clientY - box.top) / box.height * canvas.height);
    const [r, g, b] = canvas.getContext("2d").getImageData(x, y, 1, 1).data;
    info.textContent = "Color tomado.";
    change({ color: "#" + [r, g, b].map(value => value.toString(16).padStart(2, "0")).join(""), on: true });
  } else redraw();
}, true);

const label = (text, field) => make("label", { className: "f-row" }, text, field);
const panel = make("div", { className: "f-fades", id: "chromaPanel" }, make("h4", { textContent: "Croma (fondo verde)" }), info,
  label("Activar", fields.on), label("Color a quitar", fields.color), pick,
  label("Tolerancia", fields.tolerance), label("Suavizado", fields.softness), label("Detrás", fields.background), label("Color de fondo", fields.fill),
  make("button", { type: "button", className: "d-import", textContent: "Elegir imagen de fondo", onclick: () => file.click() }), file,
  make("button", { type: "button", className: "d-import", textContent: "Aplicar a todos los clips", onclick: () => {
    const selected = clip();
    if (!selected) { info.textContent = "Selecciona primero un clip de vídeo."; return; }
    for (const item of window.vanguardTimelineClips?.() || []) settings[item.id] = { ...current(selected.id) };
    remember(); redraw();
  } }));
(document.querySelector(".d-details") || $("panel-media"))?.prepend(panel);

let shownId = null;
setInterval(() => {
  const project = window.vanguardAutosave?.getProjectSnapshot?.();
  const clips = (project?.sequences?.[0]?.tracks || []).filter(track => track.type === "video").flatMap(track => track.clips);
  const added = inheritFromSplit(clips, settings);
  if (Object.keys(added).length) { Object.assign(settings, added); remember(); redraw(); }
  const selected = clip();
  if ((selected?.id ?? null) === shownId) return;
  shownId = selected?.id ?? null;
  picking = false;
  show(current(shownId));
  info.textContent = selected ? "Se aplica al clip seleccionado." : "Selecciona un clip de vídeo.";
}, 200);
