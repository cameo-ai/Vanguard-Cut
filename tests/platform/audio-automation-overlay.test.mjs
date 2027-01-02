import test from "node:test";
import assert from "node:assert/strict";
import { drawAudioAutomationOverlay, attachAudioAutomationEditing } from "../../www/src/platform/audio-automation-overlay.mjs";

function canvas(width=200,height=28) {
  const calls=[],listeners={};
  const ctx=new Proxy({}, {get(target,key){if(["save","restore","beginPath","moveTo","lineTo","stroke","arc","fill"].includes(key))return(...args)=>calls.push([key,...args]);return target[key];},set(target,key,value){target[key]=value;calls.push(["set",key,value]);return true;}});
  return {width,height,calls,listeners,style:{},getContext:()=>ctx,getBoundingClientRect:()=>({left:0,top:0,width,height}),addEventListener:(n,fn)=>listeners[n]=fn,removeEventListener:n=>delete listeners[n],setPointerCapture:()=>{}};
}
function event(x,y){return{clientX:x,clientY:y,pointerId:1,preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;}};}
test("draws clip-relative gain and pan curves with control points",()=>{
 const c=canvas();
 assert.equal(drawAudioAutomationOverlay(c,{durationFrames:100,automationGain:[{frame:0,value:0},{frame:100,value:4}],automationPan:[{frame:0,value:-1},{frame:100,value:1}]}),true);
 assert.ok(c.calls.some(x=>x[0]==="moveTo"&&x[1]===0));
 assert.ok(c.calls.some(x=>x[0]==="lineTo"&&x[1]===200));
 assert.equal(c.calls.filter(x=>x[0]==="arc").length,4);
});
test("returns false when a clip has no automation",()=>{
 const c=canvas();assert.equal(drawAudioAutomationOverlay(c,{durationFrames:50}),false);assert.equal(c.calls.length,0);
});
test("clamps automation values and frame positions to the visible clip",()=>{
 const c=canvas();drawAudioAutomationOverlay(c,{durationFrames:10,automationGain:[{frame:-10,value:9},{frame:30,value:-2}]});
 assert.deepEqual(c.calls.filter(x=>x[0]==="moveTo")[0].slice(1),[0,1]);
});
test("dragging a gain keyframe commits its new clip-relative frame and value",()=>{
 const c=canvas(),clip={durationFrames:100,automationGain:[{frame:0,value:1},{frame:100,value:3}],automationPan:[]};
 let patch;attachAudioAutomationEditing(c,clip,value=>patch=value);
 const down=event(0,10.12);c.listeners.pointerdown(down);assert.equal(down.prevented,true);
 const up=event(50,1);c.listeners.pointerup(up);
 assert.equal(patch.automationGain[0].frame,25);
 assert.equal(patch.automationGain[0].value,4);
});
test("dragging a pan keyframe cannot cross a neighboring keyframe",()=>{
 const c=canvas(),clip={durationFrames:100,automationGain:[],automationPan:[{frame:20,value:-1},{frame:40,value:0},{frame:60,value:1}]};
 let patch;attachAudioAutomationEditing(c,clip,value=>patch=value);
 c.listeners.pointerdown(event(80,21.34));c.listeners.pointerup(event(10,21.34));
 assert.equal(patch.automationPan[1].frame,21);
});
test("pointer down away from a control point does not start an edit",()=>{
 const c=canvas(),clip={durationFrames:100,automationGain:[{frame:50,value:2}],automationPan:[]};
 let commits=0;attachAudioAutomationEditing(c,clip,()=>commits++);
 c.listeners.pointerdown(event(0,0));c.listeners.pointerup(event(100,0));
 assert.equal(commits,0);
});

test("draws Bézier tangent handles for editable curve segments",()=>{
 const c=canvas();
 drawAudioAutomationOverlay(c,{durationFrames:100,automationGain:[
  {frame:0,value:1,interpolation:"bezier"},
  {frame:100,value:3}
 ]});
 assert.ok(c.calls.filter(x=>x[0]==="arc").length>=4);
 assert.ok(c.calls.filter(x=>x[0]==="lineTo").length>24);
});
test("dragging an outgoing Bézier handle commits tangent data without moving its keyframe",()=>{
 const c=canvas(),clip={durationFrames:100,automationGain:[
  {frame:0,value:1,interpolation:"bezier"},
  {frame:100,value:3}
 ],automationPan:[]};
 let patch;attachAudioAutomationEditing(c,clip,value=>patch=value);
 c.listeners.pointerdown(event(66,8.1));
 c.listeners.pointerup(event(80,1));
 assert.equal(patch.automationGain[0].frame,0);
 assert.equal(patch.automationGain[0].outTangent.frame,40);
 assert.equal(patch.automationGain[0].outTangent.value,4);
});
test("dragging a Bézier handle cannot cross the opposite handle",()=>{
 const c=canvas(),clip={durationFrames:100,automationGain:[
  {frame:0,value:1,interpolation:"bezier",outTangent:{frame:30,value:1.5}},
  {frame:100,value:3,inTangent:{frame:70,value:2.5}}
 ],automationPan:[]};
 let patch;attachAudioAutomationEditing(c,clip,value=>patch=value);
 c.listeners.pointerdown(event(60,8.6));
 c.listeners.pointerup(event(190,1));
 assert.ok(patch.automationGain[0].outTangent.frame<=70);
});

test("dragging an incoming Bézier handle preserves integer frames and stays after the previous handle",()=>{
 const c=canvas(),clip={durationFrames:100,automationGain:[
  {frame:0,value:1,interpolation:"bezier",outTangent:{frame:30,value:1.5}},
  {frame:100,value:3,inTangent:{frame:70,value:2.5}}
 ],automationPan:[]};
 let patch;attachAudioAutomationEditing(c,clip,value=>patch=value);
 c.listeners.pointerdown(event(140,5.06));
 c.listeners.pointerup(event(10,1));
 assert.equal(patch.automationGain[1].inTangent.frame,30);
 assert.ok(Number.isSafeInteger(patch.automationGain[1].inTangent.frame));
});
