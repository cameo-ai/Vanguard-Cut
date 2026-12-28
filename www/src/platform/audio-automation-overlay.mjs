/**
 * Draw automation and allow dragging existing keyframes on a clip canvas.
 * The callback receives a replacement automation array for the edited lane.
 */
export function drawAudioAutomationOverlay(canvas, clip) {
  const ctx = canvas?.getContext?.("2d");
  if (!ctx || !clip) return false;
  const width = canvas.width, height = canvas.height;
  if (!(width > 0 && height > 0)) return false;
  const gain = Array.isArray(clip.automationGain) ? clip.automationGain : [];
  const pan = Array.isArray(clip.automationPan) ? clip.automationPan : [];
  const draw = (points, min, max, top, bottom, color) => {
    if (!points.length) return;
    const x = frame => Math.max(0, Math.min(width, frame / Math.max(1, clip.durationFrames) * width));
    const y = value => bottom - (Math.max(min, Math.min(max, value)) - min) / (max - min) * (bottom - top);
    const handles = [];
    ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.6; ctx.beginPath();
    ctx.moveTo(x(points[0].frame), y(points[0].value));
    points.forEach((point, index) => {
      if (index === 0) return;
      const left = points[index - 1], right = point;
      if (left.interpolation !== "bezier") { ctx.lineTo(x(right.frame), y(right.value)); return; }
      const span = right.frame - left.frame;
      const out = left.outTangent ?? { frame: left.frame + span / 3, value: left.value + (right.value - left.value) / 3 };
      const into = right.inTangent ?? { frame: right.frame - span / 3, value: right.value - (right.value - left.value) / 3 };
      for (let step = 1; step <= 24; step++) {
        const t = step / 24, inverse = 1 - t;
        const frame = inverse**3*left.frame + 3*inverse**2*t*out.frame + 3*inverse*t**2*into.frame + t**3*right.frame;
        const value = inverse**3*left.value + 3*inverse**2*t*out.value + 3*inverse*t**2*into.value + t**3*right.value;
        ctx.lineTo(x(frame), y(value));
      }
      handles.push({handle:out,anchor:left},{handle:into,anchor:right});
    });
    ctx.stroke();
    for (const item of handles) {
      ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 1; ctx.beginPath();
      ctx.moveTo(x(item.anchor.frame), y(item.anchor.value)); ctx.lineTo(x(item.handle.frame), y(item.handle.value)); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x(item.handle.frame), y(item.handle.value), 3.2, 0, Math.PI*2); ctx.fill();
    }
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 1.6;
    for (const point of points) { ctx.beginPath(); ctx.arc(x(point.frame),y(point.value),2.8,0,Math.PI*2); ctx.fill(); }
    ctx.restore();
  };
  draw(gain,0,4,1,height*.47,"#ffe08a");
  draw(pan,-1,1,height*.56,height-1,"#8ed8ff");
  return gain.length>0 || pan.length>0;
}

function pointPosition(point, kind, width, height, duration) {
  const top = kind === "gain" ? 1 : height * .56;
  const bottom = kind === "gain" ? height * .47 : height - 1;
  const min = kind === "gain" ? 0 : -1, max = kind === "gain" ? 4 : 1;
  return { x: point.frame / Math.max(1,duration) * width, y: bottom - (point.value-min)/(max-min)*(bottom-top) };
}

function hitTest(clip, x, y, width, height, radius) {
  let hit = null, distance = radius;
  for (const [kind, points] of [["gain",clip.automationGain||[]],["pan",clip.automationPan||[]]]) {
    for (let index = 0; index < points.length; index++) {
      const point = points[index], next = points[index + 1];
      if (point.interpolation === "bezier" && next) {
        const span = next.frame - point.frame;
        const handles = [
          ["outTangent", point.outTangent ?? { frame: point.frame + span/3, value: point.value + (next.value-point.value)/3 }],
          ["inTangent", next.inTangent ?? { frame: next.frame - span/3, value: next.value - (next.value-point.value)/3 }],
        ];
        for (const [handle, value] of handles) {
          const p = pointPosition(value, kind, width, height, clip.durationFrames), d = Math.hypot(p.x-x,p.y-y);
          if (d <= distance) { distance=d; hit={kind,index:handle==="inTangent"?index+1:index,handle}; }
        }
      }
      const p=pointPosition(point,kind,width,height,clip.durationFrames),d=Math.hypot(p.x-x,p.y-y);
      if(d<=distance){distance=d;hit={kind,index};}
    }
  }
  return hit;
}

export function attachAudioAutomationEditing(canvas, clip, onCommit, options={}) {
  if (!canvas?.addEventListener || !clip || typeof onCommit!=="function") return () => {};
  const radius=Number.isFinite(options.hitRadius)?options.hitRadius:11;
  let active=null;
  const localPoint=event=>{const rect=canvas.getBoundingClientRect();return{x:event.clientX-rect.left,y:event.clientY-rect.top,width:rect.width||canvas.width,height:rect.height||canvas.height};};
  const stop=event=>{event.preventDefault?.();event.stopPropagation?.();};
  const down=event=>{
    const p=localPoint(event),hit=hitTest(clip,p.x,p.y,p.width,p.height,radius);
    if(!hit)return;
    stop(event);active={...hit,pointerId:event.pointerId};
    canvas.setPointerCapture?.(event.pointerId);
    canvas.style.cursor="grabbing";
  };
  const move=event=>{
    const p=localPoint(event);
    if(active){stop(event);return;}
    canvas.style.cursor=hitTest(clip,p.x,p.y,p.width,p.height,radius)?"grab":"";
  };
  const up=event=>{
    if(!active || (active.pointerId!==undefined && event.pointerId!==active.pointerId))return;
    stop(event);
    const target=active;active=null;canvas.style.cursor="";
    const p=localPoint(event),duration=Math.max(1,clip.durationFrames);
    const points=[...(target.kind==="gain"?clip.automationGain:clip.automationPan)];
    const original=points[target.index];
    const top=target.kind==="gain"?1:p.height*.56;
    const bottom=target.kind==="gain"?p.height*.47:p.height-1;
    const min=target.kind==="gain"?0:-1,max=target.kind==="gain"?4:1;
    const ratio=Math.max(0,Math.min(1,(bottom-p.y)/Math.max(1,bottom-top)));
    const value=Math.round((min+ratio*(max-min))*1000)/1000;
    if (target.handle) {
      const anchor=original;
      const previous=points[target.index-1],next=points[target.index+1];
      const spanPrevious=previous?anchor.frame-previous.frame:0;
      const spanNext=next?next.frame-anchor.frame:0;
      const previousOutgoing=previous?.outTangent?.frame ?? (previous&&spanPrevious?previous.frame+spanPrevious/3:anchor.frame);
      const nextIncoming=next?.inTangent?.frame ?? (next&&spanNext?next.frame-spanNext/3:anchor.frame);
      const minFrame=Math.ceil(target.handle==="outTangent"?anchor.frame:previousOutgoing);
      const maxFrame=Math.floor(target.handle==="outTangent"?nextIncoming:anchor.frame);
      const frame=Math.max(minFrame,Math.min(maxFrame,Math.round(p.x/p.width*duration)));
      points[target.index]={...original,[target.handle]:{frame,value}};
    } else {
      const minFrame=target.index>0?points[target.index-1].frame+1:0;
      const maxFrame=target.index<points.length-1?points[target.index+1].frame-1:duration;
      const frame=Math.max(minFrame,Math.min(maxFrame,Math.round(p.x/p.width*duration)));
      points[target.index]={...original,frame,value};
    }
    onCommit(target.kind==="gain"?{automationGain:points}:{automationPan:points});
  };
  const cancel=event=>{if(active && (active.pointerId===undefined||event.pointerId===active.pointerId)){active=null;canvas.style.cursor="";}};
  canvas.style.touchAction="none";
  canvas.addEventListener("pointerdown",down);
  canvas.addEventListener("pointermove",move);
  canvas.addEventListener("pointerup",up);
  canvas.addEventListener("pointercancel",cancel);
  return ()=>{canvas.removeEventListener("pointerdown",down);canvas.removeEventListener("pointermove",move);canvas.removeEventListener("pointerup",up);canvas.removeEventListener("pointercancel",cancel);};
}
