/**
 * Visual retiming inspector for the multi-track timeline.
 * Edits are committed through the editor command bus so Undo/Redo and autosave stay authoritative.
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
      <label>Velocidad (%) <input data-role="retime-speed" type="number" min="1" max="1000" step="1" value="100" style="width:100px"></label>
      <button type="button" class="secondary" data-role="retime-reset">Restablecer 100%</button>
      <button type="button" class="secondary" data-role="retime-add">＋ Punto de velocidad</button>
      <button type="button" class="secondary" data-role="retime-interpolation">Interpolación: lineal</button>
    </div>
    <canvas data-role="retime-curve" height="112" style="display:block;width:100%;height:112px;margin-top:10px;touch-action:none;border-radius:8px;background:rgba(0,0,0,.18)" aria-label="Curva de retiming. Arrastra los puntos intermedios para cambiar la velocidad."></canvas>
    <p class="hint" data-role="retime-help">Selecciona un clip de vídeo. Arrastra los puntos intermedios para crear rampas de velocidad. Cada cambio genera una entrada de Undo/Redo.</p>
  `;
  container.after(panel);
  const $ = role => panel.querySelector('[data-role="' + role + '"]');
  const canvas = $("retime-curve");
  const ctx = canvas.getContext("2d");
  let dragging = -1;
  let activeSegment = 0;
  let lastClipId = null;

  function endpoints(clip) {
    const sourceIn = Number.isFinite(clip.sourceInFrame) ? clip.sourceInFrame : 0;
    const sourceOut = Number.isFinite(clip.sourceOutFrame) ? clip.sourceOutFrame : sourceIn + clip.durationFrames;
    return [{ timelineFrame: 0, sourceFrame: sourceIn, interpolation: "linear" },
      { timelineFrame: clip.durationFrames, sourceFrame: sourceOut }];
  }
  function pointsFor(clip) { return Array.isArray(clip.timeRemap) && clip.timeRemap.length >= 2 ? clip.timeRemap.map(p => ({ ...p })) : endpoints(clip); }
  function commit(item, points) {
    execute({ type: "set-clip-retiming", trackId: item.track.id, clipId: item.clip.id, timeRemap: points });
  }
  function draw(clip) {
    if (!ctx || !clip) return;
    const dpr = Math.max(1, globalThis.devicePixelRatio || 1);
    const width = Math.max(320, Math.round(canvas.clientWidth || 600));
    const height = 112;
    canvas.width = width * dpr; canvas.height = height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    ctx.strokeStyle = "rgba(255,255,255,.12)"; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { const y = i * height / 4; ctx.beginPath(); ctx.moveTo(12,y); ctx.lineTo(width-12,y); ctx.stroke(); }
    const points = pointsFor(clip), maxSource = Math.max(points[points.length-1].sourceFrame, points[0].sourceFrame + 1);
    const minSource = points[0].sourceFrame;
    const x = p => 12 + p.timelineFrame / clip.durationFrames * (width - 24);
    const y = p => height - 12 - (p.sourceFrame - minSource) / Math.max(1,maxSource-minSource) * (height - 24);
    ctx.strokeStyle = "#62d6ad"; ctx.lineWidth = 2.5; ctx.beginPath();
    points.forEach((p,i) => { if (!i) ctx.moveTo(x(p),y(p)); else ctx.lineTo(x(p),y(p)); }); ctx.stroke();
    points.forEach((p,i) => { ctx.beginPath(); ctx.arc(x(p),y(p),i===0||i===points.length-1?4:6,0,Math.PI*2); ctx.fillStyle=i===0||i===points.length-1?"#d5fff0":"#62d6ad";ctx.fill();ctx.strokeStyle="#10221d";ctx.lineWidth=1.5;ctx.stroke(); });
    const speed = (points[points.length-1].sourceFrame - points[0].sourceFrame) / clip.durationFrames * 100;
    $("retime-speed").value = String(Math.max(1,Math.round(speed)));
    $("retime-duration").textContent = (clip.durationFrames / getFps()).toFixed(2) + " s · " + points.length + " puntos";
    $("retime-interpolation").textContent = "Interpolación: " + (points[Math.min(activeSegment,points.length-2)]?.interpolation === "bezier" ? "Bézier" : "lineal");
  }
  function render() {
    const item = getSelection();
    if (!item || item.track.type !== "video") { panel.hidden = true; lastClipId = null; return; }
    panel.hidden = false;
    const disabled = item.track.locked || item.track.enabled === false;
    $("retime-speed").disabled = disabled; $("retime-reset").disabled = disabled;
    $("retime-add").disabled = disabled || item.clip.durationFrames < 3;
    $("retime-interpolation").disabled = disabled;
    $("retime-help").textContent = disabled ? "La pista está bloqueada o deshabilitada." : "Arrastra los puntos intermedios para crear rampas. Los extremos quedan anclados al rango de origen.";
    if (lastClipId !== item.clip.id) { activeSegment = 0; lastClipId = item.clip.id; }
    draw(item.clip);
  }
  $("retime-speed").addEventListener("change", () => {
    const item=getSelection(); if(!item||item.track.type!=="video")return;
    const speed=Math.max(1,Math.min(1000,Number($("retime-speed").value)||100));
    const sourceIn=Number.isFinite(item.clip.sourceInFrame)?item.clip.sourceInFrame:0;
    const sourceOut=sourceIn+item.clip.durationFrames*speed/100;
    if(Number.isFinite(item.clip.sourceOutFrame)&&sourceOut>item.clip.sourceOutFrame){$("retime-help").textContent="La velocidad excede los fotogramas de origen disponibles.";render();return;}
    commit(item,[{timelineFrame:0,sourceFrame:sourceIn,interpolation:"linear"},{timelineFrame:item.clip.durationFrames,sourceFrame:sourceOut}]);
  });
  $("retime-reset").addEventListener("click",()=>{const item=getSelection();if(item?.track.type==="video")execute({type:"set-clip-retiming",trackId:item.track.id,clipId:item.clip.id,timeRemap:null});});
  $("retime-add").addEventListener("click",()=>{
    const item=getSelection();if(!item||item.track.type!=="video")return;
    const points=pointsFor(item.clip);if(points.length>=12)return;
    const left=points[0],right=points[points.length-1];
    const point={timelineFrame:Math.floor((left.timelineFrame+right.timelineFrame)/2),sourceFrame:(left.sourceFrame+right.sourceFrame)/2,interpolation:"linear"};
    if(points.some(p=>p.timelineFrame===point.timelineFrame)||point.timelineFrame<=left.timelineFrame||point.timelineFrame>=right.timelineFrame)return;
    points.splice(1,0,point);activeSegment=0;commit(item,points);
  });
  $("retime-interpolation").addEventListener("click",()=>{
    const item=getSelection();if(!item||item.track.type!=="video")return;
    const points=pointsFor(item.clip),index=Math.min(activeSegment,points.length-2);
    points[index]={...points[index],interpolation:points[index].interpolation==="bezier"?"linear":"bezier"};
    commit(item,points);
  });
  function pointAt(event) {
    const item=getSelection();if(!item||item.track.type!=="video")return -1;
    const rect=canvas.getBoundingClientRect(),width=canvas.clientWidth||600,height=112;
    const points=pointsFor(item.clip),sourceMin=points[0].sourceFrame,sourceMax=Math.max(points.at(-1).sourceFrame,sourceMin+1);
    const px=(event.clientX-rect.left)/rect.width*width,py=event.clientY-rect.top;
    let best=-1,distance=14;
    points.forEach((p,i)=>{if(i===0||i===points.length-1)return;const x=12+p.timelineFrame/item.clip.durationFrames*(width-24),y=height-12-(p.sourceFrame-sourceMin)/(sourceMax-sourceMin)*(height-24),d=Math.hypot(px-x,py-y);if(d<distance){distance=d;best=i;}});
    return best;
  }
  canvas.addEventListener("pointerdown",event=>{const item=getSelection();if(!item||item.track.type!=="video"||item.track.locked)return;dragging=pointAt(event);if(dragging>=0){activeSegment=Math.max(0,dragging-1);canvas.setPointerCapture(event.pointerId);}});
  canvas.addEventListener("pointerup",event=>{
    if(dragging<0)return;const item=getSelection();if(item?.track.type==="video"){
      const rect=canvas.getBoundingClientRect(),points=pointsFor(item.clip),i=dragging;
      const sourceMin=points[0].sourceFrame,sourceMax=Math.max(points.at(-1).sourceFrame,sourceMin+1);
      const ratio=Math.max(0,Math.min(1,1-(event.clientY-rect.top)/rect.height));
      const low=points[i-1].sourceFrame,high=points[i+1].sourceFrame;
      points[i]={...points[i],sourceFrame:Math.max(low,Math.min(high,sourceMin+ratio*(sourceMax-sourceMin)))};
      commit(item,points);
    }dragging=-1;
  });
  canvas.addEventListener("pointercancel",()=>{dragging=-1;});
  return render;
}
