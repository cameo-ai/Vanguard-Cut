import { createAndroidMediaEngine } from "./android-media-engine.mjs";

/**
 * Temporary Android diagnostic: plays one picked audio file through the direct
 * AudioTrack path or through the native mixer, so both can be compared on a device.
 */
export function createNativeAudioTest({ engine, report, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  let sessionId = null;
  let run = 0;

  async function close() {
    const current = sessionId;
    sessionId = null;
    if (current) await engine.closeAudioDecoder(current);
  }

  async function stop() {
    run += 1;
    await close();
    report("Detenido");
  }

  async function play(useNativeMixer) {
    const thisRun = ++run;
    const label = useNativeMixer ? "Mezclador" : "Directo";
    try {
      await close();
      const picked = await engine.pickMedia({ kind: "audio" });
      if (picked.cancelled || thisRun !== run) return;
      const session = await engine.openAudioDecoder(picked.uri);
      if (thisRun !== run) {
        await engine.closeAudioDecoder(session.sessionId);
        return;
      }
      sessionId = session.sessionId;
      await engine.startAudioPlayback(sessionId, { useNativeMixer });
      while (thisRun === run) {
        const clock = await engine.getAudioPlaybackClock(sessionId);
        if (thisRun !== run) return;
        report(`${label}: ${clock.state} ${(clock.positionUs / 1_000_000).toFixed(1)} s${clock.error ? ` · ${clock.error}` : ""}`);
        if (["completed", "error", "interrupted", "stopped"].includes(clock.state)) break;
        await wait(500);
      }
      if (thisRun === run) await close();
    } catch (error) {
      if (thisRun !== run) return;
      report(`${label}: ${error.message}`);
      await close().catch(() => {});
    }
  }

  return Object.freeze({ play, stop });
}

function mountNativeAudioTest(documentRef, engine) {
  const panel = documentRef.createElement("div");
  panel.style.cssText = "position:fixed;left:8px;bottom:8px;z-index:50;padding:8px;background:#10131b;color:#fff;border:1px solid #555;border-radius:8px;font-size:12px";
  const status = documentRef.createElement("div");
  status.textContent = "Prueba de audio nativo";
  const test = createNativeAudioTest({ engine, report: text => { status.textContent = text; } });
  panel.appendChild(status);
  for (const [text, action] of [
    ["Directo", () => test.play(false)],
    ["Mezclador", () => test.play(true)],
    ["Detener", () => test.stop().catch(error => { status.textContent = error.message; })],
  ]) {
    const button = documentRef.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.addEventListener("click", action);
    panel.appendChild(button);
  }
  documentRef.body.appendChild(panel);
}

if (typeof document !== "undefined") {
  const engine = createAndroidMediaEngine();
  if (engine.isAvailable()) mountNativeAudioTest(document, engine);
}
