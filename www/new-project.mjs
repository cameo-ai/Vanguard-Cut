import { createProject, serializeProject } from "./src/core/project-model.mjs";

/* "New project" dialog shown at start-up. */
const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
const choice = { shape: "16:9", size: 1080, fps: 30, background: "#000000" };
const group = (label, key, values, text = String) => {
  const row = make("div", { className: "n-options" });
  for (const value of values) {
    const button = make("button", { type: "button", textContent: text(value), className: choice[key] === value ? "on" : "" });
    button.onclick = () => { choice[key] = value; [...row.children].forEach(other => other.classList.toggle("on", other === button)); };
    row.append(button);
  }
  return make("div", { className: "n-row" }, make("span", { textContent: label }), row);
};
const even = value => Math.round(value / 2) * 2;
const name = make("input", { value: "Proyecto sin título", maxLength: 80 });
const background = make("input", { type: "color", value: choice.background, oninput: event => { choice.background = event.target.value; } });
const error = make("p", { className: "n-error" });
const dialog = make("dialog", { className: "n-dialog" });
const recover = make("button", { type: "button", textContent: "Recuperar trabajo anterior", hidden: true });
const create = make("button", { type: "button", className: "n-create", textContent: "Crear" });
dialog.append(
  make("h2", { textContent: "Nuevo proyecto" }),
  make("div", { className: "n-row" }, make("span", { textContent: "Nombre" }), name),
  group("Formato", "shape", ["16:9", "9:16", "1:1", "4:5", "3:4", "4:3", "21:9"]),
  group("Tamaño", "size", [720, 1080, 1440, 2160], value => value === 2160 ? "4K" : value + "p"),
  group("Fotogramas", "fps", [24, 25, 30, 50, 60], value => value + " fps"),
  make("div", { className: "n-row" }, make("span", { textContent: "Fondo" }), background),
  error, create,
  recover,
  make("button", { type: "button", textContent: "Seguir sin crear", onclick: () => { followVideo = true; create.click(); } }),
);
document.body.append(dialog);
dialog.addEventListener("cancel", event => event.preventDefault());

let followVideo = false;
create.onclick = async () => {
  const [a, b] = choice.shape.split(":").map(Number);
  const width = a >= b ? even(choice.size * a / b) : choice.size;
  const height = a >= b ? choice.size : even(choice.size * b / a);
  try {
    const project = createProject({ name: name.value.trim() || "Proyecto sin título", width, height, frameRate: { numerator: choice.fps, denominator: 1 } });
    await window.vanguardAutosave.openProjectFile({ text: async () => serializeProject(project) });
    window.vanguardFps = choice.fps;
    window.vanguardShapeChosen = !followVideo;
    document.dispatchEvent(new CustomEvent("vanguard:new-project"));
    const frame = document.getElementById("videoFrame");
    frame.style.aspectRatio = `${a}/${b}`;
    frame.style.background = choice.background;
    dialog.close();
  } catch (failure) { error.textContent = "No se pudo crear: " + failure.message; }
};

// Recovery is offered inside this dialog instead of in its own window.
const recovery = document.getElementById("recoveryModal");
const offerRecovery = () => { recover.hidden = !recovery || recovery.classList.contains("hidden"); };
if (recovery) new MutationObserver(offerRecovery).observe(recovery, { attributes: true, attributeFilter: ["class"] });
recover.onclick = () => {
  document.getElementById("restoreRecovery").click();
  dialog.close();
};

const timer = setInterval(() => {
  if (!window.vanguardAutosave) return;
  clearInterval(timer);
  offerRecovery();
  dialog.showModal();
}, 300);
