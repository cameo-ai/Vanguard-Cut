import { splitClipTimeRemap } from "../core/time-remap.mjs";

/**
 * Visual retiming inspector for the multi-track timeline.
 * A drag is committed once on pointer-up, keeping each gesture a single Undo step.
 */
export function createRetimingInspector({ container, getSelection, getFps, execute }) {
  if (!container) return () => {};
  const panel = document.createElement("section");
  panel.className = "audio-clip-controls vcut-retiming-inspector";
  panel.hidden = true;
  panel.style.marginTop = "12px";
  panel.innerHTML = `
    <div class="audio-controls-heading"><strong>Velocidad y retiming</strong><span data-role="retime-duration">—</span></div>
    <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
      <label>Velocidad media (%) <input data-role="retime-speed" type="number" min="1" max="1000" step="1" value="100" style="width:112px"></label>
      <button type="button" class="secondary" data-role="retime-reset">Restablecer 100%</button>
      <button type="button" class="secondary" data-role="retime-add">＋ Punto de velocidad</button>
      <button type="button" class="secondary" data-role="retime-interpolation">Interpolación: lineal</button>
    </div>
    <canvas data-role="retime-curve" height="156" style="display:block;width:100%;height:156px;margin-top:10px;touch-action:none;border-radius:8px;background:rgba(0,0,0,.18)" aria-label="Curva de retiming. Arrastra puntos y manejadores Bézier para cambiar la velocidad."></canvas>
    <p class="hint" data-role="retime-help">Selecciona un clip de vídeo. En segmentos Bézier, arrastra los manejadores para ajustar la rampa. Cada gesto crea una sola entrada de Undo/Redo.</p>
  `;
  container.after(panel);
  const $ = role => panel.querySelector('[data-role="' + role + '"]');
  const canvas = $("retime-curve");
  const ctx = canvas.getContext("2d");
  let drag = null;
  let dragPoints = null;
  let activeSegment = 0;
  let lastClipId = null;

  function endpoints(clip) {
    const sourceIn = Number.isFinite(clip.sourceInFrame) ? clip.sourceInFrame : 0;
    const sourceOut = Number.isFinite(clip.sourceOutFrame) ? clip.sourceOutFrame : sourceIn + clip.durationFrames;
    return [
      { timelineFrame: 0, sourceFrame: sourceIn, interpolation: "linear" },
      { timelineFrame: clip.durationFrames, sourceFrame: sourceOut },
    ];
  }
  function pointsFor(clip) {
    return Array.isArray(clip.timeRemap) && clip.timeRemap.length >= 2
      ? clip.timeRemap.map(point => ({ ...point,
        ...(point.inTangent ? { inTangent: { ...point.inTangent } } : {}),
        ...(point.outTangent ? { outTangent: { ...point.outTangent } } : {}),
      }))
      : endpoints(clip);
  }
  function defaultOut(left, right) {
    const span = right.timelineFrame - left.timelineFrame;
    return { timelineFrame: left.timelineFrame + span / 3, sourceFrame: left.sourceFrame + (right.sourceFrame - left.sourceFrame) / 3 };
  }
  function defaultIn(left, right) {
    const span = right.timelineFrame - left.timelineFrame;
    return { timelineFrame: right.timelineFrame - span / 3, sourceFrame: right.sourceFrame - (right.sourceFrame - left.sourceFrame) / 3 };
  }
  function controls(points, index) {
    const left = points[index], right = points[index + 1];
    return {
      out: left.outTangent ? { ...left.outTangent } : defaultOut(left, right),
      into: right.inTangent ? { ...right.inTangent } : defaultIn(left, right),
    };
  }
  function commit(item, points) {
    execute({ type: "set-clip-retiming", trackId: item.track.id, clipId: item.clip.id, timeRemap: points });
  }
  function geometry(clip, points, width, height) {
    const first = points[0].sourceFrame;
    const last = points[points.length - 1].sourceFrame;
    const minSource = Math.min(first, last);
    const maxSource = Math.max(last, minSource + 1);
    return {
      x: point => 12 + point.timelineFrame / clip.durationFrames * (width - 24),
      y: point => height - 14 - (point.sourceFrame - minSource) / (maxSource - minSource) * (height - 28),
      toTimeline: px => Math.max(0, Math.min(clip.durationFrames, (px - 12) / (width - 24) * clip.durationFrames)),
      toSource: py => minSource + Math.max(0, Math.min(1, (height - 14 - py) / (height - 28))) * (maxSource - minSource),
    };
  }
  function draw(clip, suppliedPoints) {
    if (!ctx || !clip || !Number.isFinite(clip.durationFrames) || clip.durationFrames <= 0) return;
    const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
    const width = Math.max(320, Math.round(canvas.clientWidth || 600));
    const height = 156;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = "rgba(255,255,255,.12)";
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const y = i * height / 4;
      ctx.beginPath(); ctx.moveTo(12, y); ctx.lineTo(width - 12, y); ctx.stroke();
    }
    const points = suppliedPoints || pointsFor(clip);
    const map = geometry(clip, points, width, height);
    const x = map.x, y = map.y;

    points.forEach((point, index) => {
      if (index >= points.length - 1 || point.interpolation !== "bezier") return;
      const right = points[index + 1];
      const { out, into } = controls(points, index);
      ctx.strokeStyle = "rgba(98,214,173,.45)";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(x(point), y(point)); ctx.lineTo(x(out), y(out)); ctx.lineTo(x(into), y(into)); ctx.lineTo(x(right), y(right)); ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = "#e7bd72";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x(point), y(point));
      ctx.bezierCurveTo(x(out), y(out), x(into), y(into), x(right), y(right));
      ctx.stroke();
      [out, into].forEach(handle => {
        ctx.beginPath(); ctx.arc(x(handle), y(handle), 5, 0, Math.PI * 2);
        ctx.fillStyle = "#e7bd72"; ctx.fill();
        ctx.strokeStyle = "#302719"; ctx.lineWidth = 1.5; ctx.stroke();
      });
    });

    ctx.strokeStyle = "#62d6ad";
    ctx.lineWidth = 2.5;
    for (let index = 0; index < points.length - 1; index++) {
      if (points[index].interpolation === "bezier") continue;
      ctx.beginPath();
      ctx.moveTo(x(points[index]), y(points[index]));
      ctx.lineTo(x(points[index + 1]), y(points[index + 1]));
      ctx.stroke();
    }
    points.forEach((point, index) => {
      ctx.beginPath(); ctx.arc(x(point), y(point), index === 0 || index === points.length - 1 ? 4 : 6, 0, Math.PI * 2);
      ctx.fillStyle = index === 0 || index === points.length - 1 ? "#d5fff0" : "#62d6ad";
      ctx.fill(); ctx.strokeStyle = "#10221d"; ctx.lineWidth = 1.5; ctx.stroke();
    });
    const speed = (points[points.length - 1].sourceFrame - points[0].sourceFrame) / clip.durationFrames * 100;
    $("retime-speed").value = String(Math.max(1, Math.round(speed)));
    $("retime-duration").textContent = (clip.durationFrames / getFps()).toFixed(2) + " s · " + points.length + " puntos";
    $("retime-interpolation").textContent = "Interpolación: " + (points[Math.min(activeSegment, points.length - 2)]?.interpolation === "bezier" ? "Bézier" : "lineal");
  }
  function render() {
    const item = getSelection();
    if (!item || item.track.type !== "video") {
      panel.hidden = true; lastClipId = null; drag = null; dragPoints = null; return;
    }
    panel.hidden = false;
    const disabled = item.track.locked || item.track.enabled === false;
    $("retime-speed").disabled = disabled;
    $("retime-reset").disabled = disabled;
    $("retime-add").disabled = disabled || item.clip.durationFrames < 3;
    $("retime-interpolation").disabled = disabled;
    canvas.style.pointerEvents = disabled ? "none" : "auto";
    $("retime-help").textContent = disabled
      ? "La pista está bloqueada o deshabilitada."
      : "Puntos verdes: velocidad. Manejadores dorados: tangentes Bézier. Selecciona un segmento y cambia su interpolación.";
    if (lastClipId !== item.clip.id) { activeSegment = 0; lastClipId = item.clip.id; }
    draw(item.clip, dragPoints);
  }
  $("retime-speed").addEventListener("change", () => {
    const item = getSelection();
    if (!item || item.track.type !== "video") return;
    const speed = Math.max(1, Math.min(1000, Number($("retime-speed").value) || 100));
    const sourceIn = Number.isFinite(item.clip.sourceInFrame) ? item.clip.sourceInFrame : 0;
    const sourceOut = sourceIn + item.clip.durationFrames * speed / 100;
    if (Number.isFinite(item.clip.sourceOutFrame) && sourceOut > item.clip.sourceOutFrame) {
      $("retime-help").textContent = "La velocidad excede los fotogramas de origen disponibles.";
      render(); return;
    }
    commit(item, [
      { timelineFrame: 0, sourceFrame: sourceIn, interpolation: "linear" },
      { timelineFrame: item.clip.durationFrames, sourceFrame: sourceOut },
    ]);
  });
  $("retime-reset").addEventListener("click", () => {
    const item = getSelection();
    if (item?.track.type === "video") execute({ type: "set-clip-retiming", trackId: item.track.id, clipId: item.clip.id, timeRemap: null });
  });
  $("retime-add").addEventListener("click", () => {
    const item = getSelection();
    if (!item || item.track.type !== "video") return;
    const points = pointsFor(item.clip);
    if (points.length >= 12) return;
    let bestIndex = 0, bestSpan = 0;
    for (let index = 0; index < points.length - 1; index++) {
      const span = points[index + 1].timelineFrame - points[index].timelineFrame;
      if (span > bestSpan) { bestSpan = span; bestIndex = index; }
    }
    if (bestSpan < 2) return;
    const left = points[bestIndex], right = points[bestIndex + 1];
    const timelineFrame = Math.floor((left.timelineFrame + right.timelineFrame) / 2);
    const split = splitClipTimeRemap({ ...item.clip, timeRemap: points }, timelineFrame);
    const leftEnd = split.left[split.left.length - 1];
    const rightStart = split.right[0];
    const join = {
      ...leftEnd,
      timelineFrame: leftEnd.timelineFrame,
      sourceFrame: leftEnd.sourceFrame,
      ...(leftEnd.inTangent ? { inTangent: leftEnd.inTangent } : {}),
      ...(rightStart.outTangent ? {
        outTangent: {
          ...rightStart.outTangent,
          timelineFrame: rightStart.outTangent.timelineFrame + timelineFrame,
        },
      } : {}),
    };
    const restoredRight = split.right.slice(1).map(point => ({
      ...point,
      timelineFrame: point.timelineFrame + timelineFrame,
      ...(point.inTangent ? { inTangent: { ...point.inTangent, timelineFrame: point.inTangent.timelineFrame + timelineFrame } } : {}),
      ...(point.outTangent ? { outTangent: { ...point.outTangent, timelineFrame: point.outTangent.timelineFrame + timelineFrame } } : {}),
    }));
    const updatedPoints = [...split.left.slice(0, -1), join, ...restoredRight];
    activeSegment = bestIndex;
    commit(item, updatedPoints);
  });
  $("retime-interpolation").addEventListener("click", () => {
    const item = getSelection();
    if (!item || item.track.type !== "video") return;
    const points = pointsFor(item.clip);
    const index = Math.min(activeSegment, points.length - 2);
    points[index] = { ...points[index], interpolation: points[index].interpolation === "bezier" ? "linear" : "bezier" };
    delete points[index].outTangent;
    delete points[index + 1].inTangent;
    commit(item, points);
  });

  function hitTest(event, item, points) {
    const rect = canvas.getBoundingClientRect();
    const width = canvas.clientWidth || 600, height = 156;
    const map = geometry(item.clip, points, width, height);
    const px = (event.clientX - rect.left) / rect.width * width;
    const py = (event.clientY - rect.top) / rect.height * height;
    const near = (point, radius = 11) => Math.hypot(px - map.x(point), py - map.y(point)) <= radius;
    for (let index = 0; index < points.length - 1; index++) {
      if (points[index].interpolation !== "bezier") continue;
      const { out, into } = controls(points, index);
      if (near(out, 12)) return { type: "out", index };
      if (near(into, 12)) return { type: "in", index: index + 1 };
    }
    for (let index = 1; index < points.length - 1; index++) {
      if (near(points[index], 12)) return { type: "point", index };
    }
    for (let index = 0; index < points.length - 1; index++) {
      if (near(points[index], 14) || near(points[index + 1], 14)) {
        return { type: "select", index };
      }
    }
    const timelineFrame = map.toTimeline(px);
    const segment = Math.max(0, points.findIndex((point, index) => index < points.length - 1 &&
      timelineFrame >= point.timelineFrame && timelineFrame <= points[index + 1].timelineFrame));
    return { type: "select", index: segment };
  }
  function updateDrag(event) {
    if (!drag || !dragPoints) return;
    const item = getSelection();
    if (!item || item.track.type !== "video") return;
    const rect = canvas.getBoundingClientRect();
    const width = canvas.clientWidth || 600, height = 156;
    const map = geometry(item.clip, dragPoints, width, height);
    const px = (event.clientX - rect.left) / rect.width * width;
    const py = (event.clientY - rect.top) / rect.height * height;
    const index = drag.index;
    if (drag.type === "point") {
      const point = dragPoints[index];
      point.sourceFrame = Math.max(dragPoints[index - 1].sourceFrame,
        Math.min(dragPoints[index + 1].sourceFrame, map.toSource(py)));
    } else {
      const leftIndex = drag.type === "out" ? index : index - 1;
      const left = dragPoints[leftIndex], right = dragPoints[leftIndex + 1];
      const pair = controls(dragPoints, leftIndex);
      const opposite = drag.type === "out" ? pair.into : pair.out;
      const tangent = {
        timelineFrame: map.toTimeline(px),
        sourceFrame: map.toSource(py),
      };
      if (drag.type === "out") {
        tangent.timelineFrame = Math.max(left.timelineFrame, Math.min(opposite.timelineFrame, tangent.timelineFrame));
        tangent.sourceFrame = Math.max(left.sourceFrame, Math.min(opposite.sourceFrame, tangent.sourceFrame));
        left.outTangent = tangent;
      } else {
        tangent.timelineFrame = Math.max(opposite.timelineFrame, Math.min(right.timelineFrame, tangent.timelineFrame));
        tangent.sourceFrame = Math.max(opposite.sourceFrame, Math.min(right.sourceFrame, tangent.sourceFrame));
        right.inTangent = tangent;
      }
    }
    draw(item.clip, dragPoints);
  }
  canvas.addEventListener("pointerdown", event => {
    const item = getSelection();
    if (!item || item.track.type !== "video" || item.track.locked || item.track.enabled === false) return;
    dragPoints = pointsFor(item.clip);
    const hit = hitTest(event, item, dragPoints);
    activeSegment = hit.type === "in" ? hit.index - 1 : hit.index;
    if (hit.type === "point" || hit.type === "out" || hit.type === "in") {
      drag = hit;
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
    } else {
      drag = null; dragPoints = null;
      draw(item.clip);
    }
    render();
  });
  canvas.addEventListener("pointermove", updateDrag);
  canvas.addEventListener("pointerup", event => {
    if (!drag) return;
    updateDrag(event);
    const item = getSelection();
    const points = dragPoints;
    drag = null; dragPoints = null;
    if (item?.track.type === "video" && points) commit(item, points);
    else render();
  });
  canvas.addEventListener("pointercancel", () => { drag = null; dragPoints = null; render(); });
  return render;
}
