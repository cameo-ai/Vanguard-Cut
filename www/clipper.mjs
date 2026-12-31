import { groupWords } from "./src/core/caption-mapping.mjs";
import { pickHighlights, removePauses, removeFillers } from "./src/core/highlights.mjs";

/* Recorte automático a partir de la voz (solo escritorio). */
const make = (tag, props = {}, ...children) => { const el = Object.assign(document.createElement(tag), props); el.append(...children); return el; };
const select = options => make("select", {}, ...options.map(([value, textContent]) => make("option", { value, textContent })));
if (window.vanguardDesktop?.transcribe) {
  const language = select([["spanish", "Español"], ["portuguese", "Português"], ["english", "English"]]);
  const type = select([["any", "Cualquier contenido"], ["interview", "Entrevista"], ["demo", "Demo de producto"], ["tutorial", "Tutorial"], ["podcast", "Pódcast"]]);
  const length = select([["0", "Duración automática"], ["15", "Hasta 15 s"], ["30", "Hasta 30 s"], ["60", "Hasta 1 min"], ["180", "Hasta 3 min"]]);
  const order = select([["time", "Cronológico"], ["score", "Lo mejor primero"]]);
  const describe = make("textarea", { rows: 2, placeholder: "Palabras de los momentos que quieres destacar" });
  const status = make("p", { textContent: "Funciona con vídeos con voz. Puedes deshacer con ↶." });
  const run = make("button", { type: "button", className: "n-create", textContent: "Obtener clips" });
  const dialog = make("dialog", { className: "n-dialog k-dialog" }, make("h2", { textContent: "Recortadora por transcripción" }),
    language, type, length, order, describe, status, run, make("button", { type: "button", textContent: "Cerrar", onclick: () => dialog.close() }));
  document.body.append(dialog);
  const work = async (button, choose) => {
    button.disabled = true;
    try {
      const video = document.getElementById("video");
      if (!video.currentSrc) throw new Error("Importa un vídeo primero.");
      status.textContent = "Escuchando el vídeo…";
      const audio = new AudioContext({ sampleRate: 16000 });
      const decoded = await audio.decodeAudioData(await (await fetch(video.currentSrc)).arrayBuffer());
      const samples = new Float32Array(decoded.length);
      for (let channel = 0; channel < decoded.numberOfChannels; channel++) decoded.getChannelData(channel).forEach((v, i) => { samples[i] += v / decoded.numberOfChannels; });
      await audio.close();
      const words = await window.vanguardDesktop.transcribe({ samples, language: language.value });
      const picked = choose(words);
      if (!picked.length) throw new Error("No se encontraron frases para esa duración.");
      window.vanguardKeepRanges(document.getElementById("clipName").textContent, picked);
      status.textContent = picked.length + " tramos colocados en la línea de tiempo.";
    } catch (error) {
      status.textContent = "No se pudo: " + error.message;
    } finally { button.disabled = false; }
  };
  run.onclick = () => work(run, words => pickHighlights(groupWords(words, 14, 8), { seconds: Number(length.value), type: type.value, describe: describe.value, order: order.value }));
  for (const [label, choose] of [["Quitar pausas", words => removePauses(words)], ["Quitar muletillas", words => removeFillers(words)]]) {
    const button = make("button", { type: "button", textContent: label });
    button.onclick = () => work(button, choose);
    run.after(button);
  }
  document.getElementById("panel-media")?.prepend(make("button", { type: "button", className: "d-import", textContent: "✂ Recortar con IA", onclick: () => dialog.showModal() }));
  document.querySelector(".timeline-actions")?.append(make("button", { type: "button", className: "secondary", textContent: "✂ Recortar con IA", onclick: () => dialog.showModal() }));
}
