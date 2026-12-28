import test from "node:test";
import assert from "node:assert/strict";
import { drawAudioAutomationOverlay } from "../../www/src/platform/audio-automation-overlay.mjs";

function canvas(width=200,height=28) {
  const calls=[];
  const ctx=new Proxy({}, {get(target,key){if(key==="save"||key==="restore"||key==="beginPath"||key==="moveTo"||key==="lineTo"||key==="stroke"||key==="arc"||key==="fill") return (...args)=>calls.push([key,...args]);return target[key];},set(target,key,value){target[key]=value;calls.push(["set",key,value]);return true;}});
  return {width,height,calls,getContext:()=>ctx};
}
test("draws clip-relative gain and pan curves with control points",()=>{
 const c=canvas();
 assert.equal(drawAudioAutomationOverlay(c,{durationFrames:100,automationGain:[{frame:0,value:0},{frame:100,value:4}],automationPan:[{frame:0,value:-1},{frame:100,value:1}]}),true);
 assert.ok(c.calls.some(x=>x[0]==="moveTo"&&x[1]===0));
 assert.ok(c.calls.some(x=>x[0]==="lineTo"&&x[1]===200));
 assert.equal(c.calls.filter(x=>x[0]==="arc").length,4);
});
test("returns false when a clip has no automation",()=>{
 const c=canvas();
 assert.equal(drawAudioAutomationOverlay(c,{durationFrames:50}),false);
 assert.equal(c.calls.length,0);
});
test("clamps automation values and frame positions to the visible clip",()=>{
 const c=canvas();
 drawAudioAutomationOverlay(c,{durationFrames:10,automationGain:[{frame:-10,value:9},{frame:30,value:-2}]});
 const moves=c.calls.filter(x=>x[0]==="moveTo");
 assert.deepEqual(moves[0].slice(1),[0,1]);
});
