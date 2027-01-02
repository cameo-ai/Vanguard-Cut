/** Browser Web Audio mixer with per-track gain, stereo pan and peak metering. */
export function createBrowserAudioMixer({registry, AudioContextCtor=globalThis.AudioContext||globalThis.webkitAudioContext, startLeadSeconds=0.025, driftToleranceSeconds=0.18, onError=()=>{}, onStateChange=()=>{}}={}) {
  if (!registry || typeof registry.acquire !== "function") throw new TypeError("A media registry is required.");
  if (typeof AudioContextCtor !== "function") throw new TypeError("Web Audio is not available in this browser.");
  if (!Number.isFinite(startLeadSeconds) || startLeadSeconds < 0) throw new RangeError("startLeadSeconds must be non-negative.");
  if (!Number.isFinite(driftToleranceSeconds) || driftToleranceSeconds <= 0) throw new RangeError("driftToleranceSeconds must be positive.");
  let context=null, playing=false, disposed=false, latestPlan=null, playGeneration=0;
  const buffers=new Map(), active=new Map(), starting=new Set(), waveforms=new Map(), trackNodes=new Map();
  function assertActive(){if(disposed)throw new Error("Audio mixer has been disposed.");}
  function ctx(){assertActive();if(!context){context=new AudioContextCtor();context.addEventListener?.("statechange",()=>{try{onStateChange(context.state);}catch{}});}return context;}
  async function decode(id){
    if(buffers.has(id))return buffers.get(id);
    const task=(async()=>{const lease=registry.acquire(id);if(!lease)return null;try{return await ctx().decodeAudioData(await lease.blob.arrayBuffer());}finally{lease.release();}})();
    buffers.set(id,task);try{const value=await task;if(!value)buffers.delete(id);return value;}catch(error){buffers.delete(id);throw error;}
  }
  function stop(entry){try{entry.source.stop();}catch{}try{entry.source.disconnect();}catch{}try{entry.gain.disconnect();}catch{}try{entry.clipPanner?.disconnect();}catch{}}
  function stopAll(){for(const entry of active.values())stop(entry);active.clear();}
  const desired=()=>new Map((latestPlan?.audioLayers||[]).filter(x=>x.mediaId).map(x=>[x.clipId,x]));
  function trackChain(layer){
    const audio=ctx(),id=layer.trackId||"__default__";
    let chain=trackNodes.get(id);
    if(!chain){
      const gain=audio.createGain(), analyser=audio.createAnalyser?.()||null, panner=audio.createStereoPanner?.()||null;
      if(analyser){analyser.fftSize=256;if(panner){gain.connect(panner);panner.connect(analyser);}else gain.connect(analyser);analyser.connect((globalThis.vanguardAudioBus?.(audio)||audio.destination));}
      else {if(panner){gain.connect(panner);panner.connect((globalThis.vanguardAudioBus?.(audio)||audio.destination));}else gain.connect((globalThis.vanguardAudioBus?.(audio)||audio.destination));}
      chain={gain,panner,analyser,samples:analyser?new Float32Array(analyser.fftSize):null};trackNodes.set(id,chain);
    }
    chain.gain.gain.setTargetAtTime(Math.max(0,Math.min(4,Number.isFinite(layer.trackGain)?layer.trackGain:1)),audio.currentTime,0.015);
    if(chain.panner)chain.panner.pan.setTargetAtTime(Math.max(-1,Math.min(1,Number.isFinite(layer.pan)?layer.pan:0)),audio.currentTime,0.015);
    return chain;
  }
  async function start(layer){
    if(!playing||starting.has(layer.clipId)||active.has(layer.clipId))return;
    starting.add(layer.clipId);
    const generation=playGeneration;
    let retry=false;
    try{
      const buffer=await decode(layer.mediaId);
      if(!buffer||!playing||disposed)return;
      if(generation!==playGeneration){retry=playing;return;}
      const current=desired().get(layer.clipId);
      if(!current||current.mediaId!==layer.mediaId){retry=Boolean(current&&playing);return;}
      const audio=ctx();
      if(audio.state!=="running"){retry=playing;return;}
      const offset=Math.max(0,current.sourceTimeSeconds||0);
      if(offset>=buffer.duration)return;
      const remain=Number.isFinite(current.remainingDurationSeconds)?Math.max(0,current.remainingDurationSeconds):buffer.duration-offset;
      const duration=Math.min(buffer.duration-offset,remain);
      if(duration<=0)return;
      const source=audio.createBufferSource(),gain=audio.createGain(),clipPanner=audio.createStereoPanner?.()||null,chain=trackChain(current);
      source.buffer=buffer;
      gain.gain.value=Math.max(0,Math.min(4,Number.isFinite(current.gain)?current.gain:1));
      source.connect(gain);
      if(clipPanner){
        clipPanner.pan.value=Math.max(-1,Math.min(1,Number.isFinite(current.clipPan)?current.clipPan:0));
        gain.connect(clipPanner);
        clipPanner.connect(chain.gain);
      }else gain.connect(chain.gain);
      const startedAt=audio.currentTime,when=startedAt+startLeadSeconds;
      source.start(when,offset,duration);
      active.set(current.clipId,{source,gain,clipPanner,mediaId:current.mediaId,trackId:current.trackId,startOffset:offset,startedAt});
    }catch(error){try{onError(error,layer);}catch{}}
    finally{
      starting.delete(layer.clipId);
      if(retry&&playing&&!disposed)queueMicrotask(reconcile);
    }
  }
  function reconcile(){if(!playing||!context||context.state!=="running")return;const wanted=desired();
    for(const [id,entry] of active){const layer=wanted.get(id);if(!layer||layer.mediaId!==entry.mediaId||(layer.trackId||"__default__")!==(entry.trackId||"__default__")){stop(entry);active.delete(id);continue;}
      const expected=entry.startOffset+Math.max(0,context.currentTime-entry.startedAt),actual=Number(layer.sourceTimeSeconds)||0;
      if(Math.abs(expected-actual)>driftToleranceSeconds){stop(entry);active.delete(id);void start(layer);}
      else {entry.gain.gain.setTargetAtTime(Math.max(0,Math.min(4,Number.isFinite(layer.gain)?layer.gain:1)),context.currentTime,0.015);if(entry.clipPanner)entry.clipPanner.pan.setTargetAtTime(Math.max(-1,Math.min(1,Number.isFinite(layer.clipPan)?layer.clipPan:0)),context.currentTime,0.015);trackChain(layer);}
    }
    const usedTracks=new Set([...wanted.values()].map(layer=>layer.trackId||"__default__"));
    for(const [trackId,chain] of trackNodes){
      if(usedTracks.has(trackId))continue;
      try{chain.gain.disconnect();}catch{}
      try{chain.panner?.disconnect();}catch{}
      try{chain.analyser?.disconnect();}catch{}
      trackNodes.delete(trackId);
    }
    for(const [id,layer] of wanted)if(!active.has(id)&&!starting.has(id))void start(layer);
  }
  async function getWaveform(mediaId,bars=96){
    assertActive();if(!Number.isSafeInteger(bars)||bars<8||bars>512)throw new RangeError("Waveform bars must be between 8 and 512.");
    const key=mediaId+":"+bars;if(waveforms.has(key))return waveforms.get(key);
    const task=(async()=>{const buffer=await decode(mediaId);if(!buffer)return null;const peaks=new Array(bars).fill(0),channels=buffer.numberOfChannels||1,length=buffer.length||0;
      for(let i=0;i<bars;i++){const from=Math.floor(i*length/bars),to=Math.max(from+1,Math.floor((i+1)*length/bars));let peak=0;
        for(let c=0;c<channels;c++){const data=buffer.getChannelData(c);for(let j=from;j<Math.min(to,length);j++)peak=Math.max(peak,Math.abs(data[j]||0));}
        peaks[i]=Math.round(Math.min(1,peak)*1000)/1000;}return peaks;})();
    waveforms.set(key,task);try{const peaks=await task;if(!peaks)waveforms.delete(key);return peaks;}catch(error){waveforms.delete(key);throw error;}
  }
  function getLevels(){
    const levels={};
    for(const [id,chain] of trackNodes){let peak=0,rms=0;
      if(chain.analyser&&chain.samples){chain.analyser.getFloatTimeDomainData(chain.samples);let sum=0;for(const sample of chain.samples){const value=Math.abs(sample);peak=Math.max(peak,value);sum+=sample*sample;}rms=Math.sqrt(sum/chain.samples.length);}
      levels[id]={peak:Math.min(1,peak),rms:Math.min(1,rms)};
    }
    return levels;
  }
  async function play(){
    assertActive();
    const generation=++playGeneration;
    playing=true;
    await ctx().resume();
    if(disposed||!playing||generation!==playGeneration)return;
    reconcile();
  }
  function pause(){if(disposed)return;playGeneration++;playing=false;stopAll();}
  function resync(){assertActive();stopAll();}
  function update(plan){assertActive();latestPlan=plan;reconcile();}
  async function dispose(){if(disposed)return;pause();disposed=true;buffers.clear();waveforms.clear();for(const chain of trackNodes.values()){try{chain.gain.disconnect();}catch{}try{chain.panner?.disconnect();}catch{}try{chain.analyser?.disconnect();}catch{}}trackNodes.clear();if(context&&context.state!=="closed"){try{await context.close();}catch{}}context=null;}
  function getClockTimeMs(){assertActive();return (context?.currentTime??0)*1000+startLeadSeconds*1000;}
  return {play,pause,resync,update,getWaveform,getLevels,getClockTimeMs,stats:()=>({activeSources:active.size,cachedBuffers:buffers.size,trackNodes:trackNodes.size,playing,contextState:context?.state||"uninitialized"}),dispose};
}
