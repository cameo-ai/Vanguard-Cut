import test from "node:test";
import assert from "node:assert/strict";
import { createBrowserAudioMixer } from "../../www/src/platform/browser-audio-mixer.mjs";
class FakeAudioContext {
 constructor(){this.currentTime=0;this.state="suspended";this.destination={};this.sources=[];this.panners=[];this.gains=[];this.analysers=[];this.listeners=new Map();}
 addEventListener(name,callback){const list=this.listeners.get(name)||[];list.push(callback);this.listeners.set(name,list);}
 emit(name){for(const callback of this.listeners.get(name)||[])callback();}
 setState(state){this.state=state;this.emit("statechange");}
 async resume(){this.setState("running");} async close(){this.setState("closed");}
 async decodeAudioData(){return {duration:30};}
 createBufferSource(){const s={stopped:false,connect(){},disconnect(){},start(...a){this.args=a;},stop(){this.stopped=true;}};this.sources.push(s);return s;}
 createGain(){const node={gain:{value:1,setTargetAtTime(v){this.value=v;}},connect(){},disconnect(){this.disconnected=true;}};this.gains.push(node);return node;}
 createStereoPanner(){const p={pan:{value:0,setTargetAtTime(v){this.value=v;}},connect(){},disconnect(){this.disconnected=true;}};this.panners.push(p);return p;}
 createAnalyser(){const node={fftSize:32,getFloatTimeDomainData(a){a.fill(.25);},connect(){},disconnect(){this.disconnected=true;}};this.analysers.push(node);return node;}
}
const registry=()=>({acquire(){return {blob:{async arrayBuffer(){return new ArrayBuffer(8);}},release(){}};}});
const plan=xs=>({audioLayers:xs.map((x,i)=>({clipId:x.id||"c"+i,mediaId:x.media||"m"+i,sourceTimeSeconds:x.time??2,remainingDurationSeconds:5,gain:x.gain??1}))});
test("mixes concurrent clips and keeps sources across adjacent frame plans",async()=>{
 let ctx;const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:class extends FakeAudioContext{constructor(){super();ctx=this;}}});
 await mixer.play();mixer.update(plan([{id:"a",media:"m1"},{id:"b",media:"m2",gain:.4}]));await new Promise(r=>setTimeout(r,0));
 assert.equal(mixer.stats().activeSources,2);const sources=[...ctx.sources];ctx.currentTime+=1/30;
 mixer.update(plan([{id:"a",media:"m1",time:2+1/30},{id:"b",media:"m2",time:2+1/30,gain:.4}]));
 assert.deepEqual(ctx.sources,sources);mixer.pause();assert.equal(mixer.stats().activeSources,0);assert.ok(sources.every(x=>x.stopped));await mixer.dispose();
});
test("restarts sources after seek discontinuity and stops clips removed from plan",async()=>{
 let ctx;const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:class extends FakeAudioContext{constructor(){super();ctx=this;}},driftToleranceSeconds:.1});
 await mixer.play();mixer.update(plan([{id:"a",media:"m1",time:1}]));await new Promise(r=>setTimeout(r,0));const first=ctx.sources[0];
 mixer.update(plan([{id:"a",media:"m1",time:8}]));await new Promise(r=>setTimeout(r,0));assert.equal(first.stopped,true);
 mixer.update(plan([]));assert.equal(mixer.stats().activeSources,0);await mixer.dispose();
});
test("validates mixer dependencies",()=>{assert.throws(()=>createBrowserAudioMixer({registry:{}}),/registry/);assert.throws(()=>createBrowserAudioMixer({registry:registry(),AudioContextCtor:null}),/Web Audio/);});
test("caches waveform peaks from decoded audio",async()=>{
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:class extends FakeAudioContext{async decodeAudioData(){return {duration:4,length:8,numberOfChannels:1,getChannelData(){return Float32Array.from([0,.1,-.2,.3,-.4,.5,-.6,.7]);}};}}});
 const peaks=await mixer.getWaveform("m1",8);assert.equal(peaks.length,8);assert.ok(peaks.some(x=>x>.5));assert.equal(await mixer.getWaveform("m1",8),peaks);await mixer.dispose();
});

test("retries waveform extraction after media becomes available",async()=>{
 let available=false;
 const mediaRegistry={acquire(){if(!available)return null;return {blob:{async arrayBuffer(){return new ArrayBuffer(8);}},release(){}};}};
 const mixer=createBrowserAudioMixer({registry:mediaRegistry,AudioContextCtor:class extends FakeAudioContext{async decodeAudioData(){return {duration:4,length:8,numberOfChannels:1,getChannelData(){return Float32Array.from([0,.1,-.2,.3,-.4,.5,-.6,.7]);}};}}});
 assert.equal(await mixer.getWaveform("late-media",8),null);
 available=true;
 const peaks=await mixer.getWaveform("late-media",8);
 assert.equal(peaks.length,8);
 assert.ok(peaks.some(value=>value>.5));
 await mixer.dispose();
});

test("reconnects a playing clip when it moves to another audio track",async()=>{
 let context;class MoveTrackContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:MoveTrackContext});
 await mixer.play();
 const layer={clipId:"moving-clip",mediaId:"moving-media",sourceTimeSeconds:0,remainingDurationSeconds:4,gain:1,trackGain:1,pan:0,clipPan:0};
 mixer.update({audioLayers:[{...layer,trackId:"track-A"}]});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(context.sources.length,1);
 const first=context.sources[0];
 mixer.update({audioLayers:[{...layer,trackId:"track-B"}]});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(first.stopped,true);
 assert.equal(context.sources.length,2);
 assert.equal(mixer.stats().activeSources,1);
 assert.equal(mixer.stats().trackNodes,1);
 mixer.pause();
 await mixer.dispose();
});

test("routes each track through gain, stereo pan and a readable peak meter",async()=>{
 let context;
 class MeterContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:MeterContext});
 await mixer.play();mixer.update({audioLayers:[{clipId:"a",trackId:"track-A",mediaId:"m1",sourceTimeSeconds:0,remainingDurationSeconds:4,gain:.8,trackGain:1.5,pan:-.5}]});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(mixer.stats().activeSources,1);
 assert.equal(context.sources.length,1);
 const levels=mixer.getLevels();
 assert.ok(levels["track-A"].peak>.2);
 assert.ok(levels["track-A"].rms>.2);
 mixer.pause();await mixer.dispose();
});

test("applies per-clip automation pan independently of track pan",async()=>{
 let context;class PanContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:PanContext});
 await mixer.play();mixer.update({audioLayers:[{clipId:"clip-left",trackId:"track-center",mediaId:"m1",sourceTimeSeconds:0,remainingDurationSeconds:4,gain:1,trackGain:1,pan:0,clipPan:-.75}]});
 await new Promise(resolve=>setTimeout(resolve,0));assert.equal(mixer.stats().activeSources,1);assert.equal(context.panners[0].pan.value,-.75);
 mixer.update({audioLayers:[{clipId:"clip-left",trackId:"track-center",mediaId:"m1",sourceTimeSeconds:.01,remainingDurationSeconds:4,gain:1,trackGain:1,pan:0,clipPan:.5}]});
 await new Promise(resolve=>setTimeout(resolve,0));assert.equal(context.panners[0].pan.value,.5);mixer.pause();await mixer.dispose();
});

test("exposes an audio-master clock aligned with the scheduled source start",async()=>{
 let context;class ClockContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:ClockContext,startLeadSeconds:.025});
 await mixer.play();
 assert.equal(mixer.getClockTimeMs(),25);
 mixer.update(plan([{id:"clocked",media:"m-clock",time:0}]));
 await new Promise(resolve=>setTimeout(resolve,0));
 const source=context.sources[0];
 assert.deepEqual(source.args,[.025,0,5]);
 context.currentTime=.1;
 assert.equal(mixer.getClockTimeMs(),125);
 mixer.update(plan([{id:"clocked",media:"m-clock",time:.1}]));
 assert.equal(context.sources.length,1);
 assert.equal(source.stopped,false);
 mixer.pause();
 await mixer.dispose();
});

test("explicit resync restarts audio even for seeks smaller than drift tolerance",async()=>{
 let context;class SeekContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:SeekContext,driftToleranceSeconds:.18});
 await mixer.play();mixer.update(plan([{id:"small-seek",media:"m-seek",time:1}]));
 await new Promise(resolve=>setTimeout(resolve,0));
 const before=context.sources[0];
 mixer.resync();
 mixer.update(plan([{id:"small-seek",media:"m-seek",time:1.0333333333}]));
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(before.stopped,true);
 assert.equal(context.sources.length,2);
 assert.ok(Math.abs(context.sources[1].args[1]-1.0333333333)<1e-9);
 mixer.pause();await mixer.dispose();
});

test("reports AudioContext interruptions so the preview can pause its transport",async()=>{
 let context;const states=[];
 class InterruptContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:InterruptContext,onStateChange:state=>states.push(state)});
 await mixer.play();
 assert.deepEqual(states,["running"]);
 context.setState("interrupted");
 assert.deepEqual(states,["running","interrupted"]);
 context.setState("running");
 assert.deepEqual(states,["running","interrupted","running"]);
 await mixer.dispose();
});

test("does not resume playback when pause wins a pending AudioContext resume",async()=>{
 let context,finishResume;
 class DelayedResumeContext extends FakeAudioContext{
  constructor(){super();context=this;}
  resume(){return new Promise(resolve=>{finishResume=()=>{this.setState("running");resolve();};});}
 }
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:DelayedResumeContext});
 const pending=mixer.play();
 mixer.pause();
 finishResume();
 await pending;
 mixer.update(plan([{id:"stale-play",media:"m-stale",time:0}]));
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(mixer.stats().playing,false);
 assert.equal(mixer.stats().activeSources,0);
 assert.equal(context.sources.length,0);
 await mixer.dispose();
});


test("does not let a stale decode from a paused session create a source in the next session",async()=>{
 let context,finishDecode;
 class DelayedDecodeContext extends FakeAudioContext{
  constructor(){super();context=this;}
  decodeAudioData(){return new Promise(resolve=>{finishDecode=()=>resolve({duration:30});});}
 }
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:DelayedDecodeContext});
 await mixer.play();
 mixer.update(plan([{id:"same-clip",media:"same-media",time:3}]));
 await Promise.resolve();
 mixer.pause();
 await mixer.play();
 mixer.update(plan([{id:"same-clip",media:"same-media",time:3}]));
 finishDecode();
 await new Promise(resolve=>setTimeout(resolve,0));
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(context.sources.length,1);
 assert.equal(mixer.stats().activeSources,1);
 assert.deepEqual(context.sources[0].args,[.025,3,5]);
 mixer.pause();
 await mixer.dispose();
});


test("releases per-track processing nodes when tracks leave the playback plan",async()=>{
 let context;class TrackCleanupContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:TrackCleanupContext});
 await mixer.play();
 mixer.update({audioLayers:[{clipId:"clip-A",trackId:"track-A",mediaId:"m-A",sourceTimeSeconds:0,remainingDurationSeconds:4,gain:1,trackGain:1,pan:0}]});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(mixer.stats().trackNodes,1);
 const trackGain=context.gains[0];
 const trackPanner=context.panners[0];
 const trackAnalyser=context.analysers[0];
 mixer.update({audioLayers:[]});
 assert.equal(mixer.stats().activeSources,0);
 assert.equal(mixer.stats().trackNodes,0);
 assert.equal(trackGain.disconnected,true);
 assert.equal(trackPanner.disconnected,true);
 assert.equal(trackAnalyser.disconnected,true);
 await mixer.dispose();
});


test("disconnects per-track processing nodes when the mixer is disposed",async()=>{
 let context;class DisposeContext extends FakeAudioContext{constructor(){super();context=this;}}
 const mixer=createBrowserAudioMixer({registry:registry(),AudioContextCtor:DisposeContext});
 await mixer.play();
 mixer.update({audioLayers:[{clipId:"dispose-clip",trackId:"dispose-track",mediaId:"m-dispose",sourceTimeSeconds:0,remainingDurationSeconds:4,gain:1,trackGain:1,pan:0}]});
 await new Promise(resolve=>setTimeout(resolve,0));
 const trackGain=context.gains[0],trackPanner=context.panners[0],trackAnalyser=context.analysers[0];
 assert.equal(mixer.stats().trackNodes,1);
 await mixer.dispose();
 assert.equal(trackGain.disconnected,true);
 assert.equal(trackPanner.disconnected,true);
 assert.equal(trackAnalyser.disconnected,true);
 assert.equal(mixer.stats().trackNodes,0);
});
