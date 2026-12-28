/** Browser Web Audio mixer for concurrent timeline audio layers. */
export function createBrowserAudioMixer({registry, AudioContextCtor=globalThis.AudioContext||globalThis.webkitAudioContext, startLeadSeconds=0.025, driftToleranceSeconds=0.18, onError=()=>{}}={}) {
  if (!registry || typeof registry.acquire !== "function") throw new TypeError("A media registry is required.");
  if (typeof AudioContextCtor !== "function") throw new TypeError("Web Audio is not available in this browser.");
  if (!Number.isFinite(startLeadSeconds) || startLeadSeconds < 0) throw new RangeError("startLeadSeconds must be non-negative.");
  if (!Number.isFinite(driftToleranceSeconds) || driftToleranceSeconds <= 0) throw new RangeError("driftToleranceSeconds must be positive.");
  let context=null, playing=false, disposed=false, latestPlan=null;
  const buffers=new Map(), active=new Map(), starting=new Set(), waveforms=new Map();
  function assertActive(){if(disposed)throw new Error("Audio mixer has been disposed.");}
  function ctx(){assertActive();if(!context)context=new AudioContextCtor();return context;}
  async function decode(id){
    if(buffers.has(id))return buffers.get(id);
    const task=(async()=>{const lease=registry.acquire(id);if(!lease)return null;try{return await ctx().decodeAudioData(await lease.blob.arrayBuffer());}finally{lease.release();}})();
    buffers.set(id,task);try{const value=await task;if(!value)buffers.delete(id);return value;}catch(error){buffers.delete(id);throw error;}
  }
  function stop(entry){try{entry.source.stop();}catch{}try{entry.source.disconnect();}catch{}try{entry.gain.disconnect();}catch{}}
  function stopAll(){for(const entry of active.values())stop(entry);active.clear();}
  const desired=()=>new Map((latestPlan?.audioLayers||[]).filter(x=>x.mediaId).map(x=>[x.clipId,x]));
  async function start(layer){
    if(!playing||starting.has(layer.clipId)||active.has(layer.clipId))return;starting.add(layer.clipId);
    try{const buffer=await decode(layer.mediaId);if(!buffer||!playing)return;const current=desired().get(layer.clipId);if(!current||current.mediaId!==layer.mediaId)return;
      const audio=ctx(),offset=Math.max(0,current.sourceTimeSeconds||0);if(offset>=buffer.duration)return;
      const remain=Number.isFinite(current.remainingDurationSeconds)?Math.max(0,current.remainingDurationSeconds):buffer.duration-offset;
      const duration=Math.min(buffer.duration-offset,remain);if(duration<=0)return;
      const source=audio.createBufferSource(),gain=audio.createGain();source.buffer=buffer;
      gain.gain.value=Math.max(0,Math.min(4,Number.isFinite(current.gain)?current.gain:1));source.connect(gain);gain.connect(audio.destination);
      const when=audio.currentTime+startLeadSeconds;source.start(when,offset,duration);
      active.set(current.clipId,{source,gain,mediaId:current.mediaId,startOffset:offset,startedAt:when});
    }catch(error){try{onError(error,layer);}catch{}}finally{starting.delete(layer.clipId);}
  }
  function reconcile(){if(!playing||!context||context.state!=="running")return;const wanted=desired();
    for(const [id,entry] of active){const layer=wanted.get(id);if(!layer||layer.mediaId!==entry.mediaId){stop(entry);active.delete(id);continue;}
      const expected=entry.startOffset+Math.max(0,context.currentTime-entry.startedAt),actual=Number(layer.sourceTimeSeconds)||0;
      if(Math.abs(expected-actual)>driftToleranceSeconds){stop(entry);active.delete(id);void start(layer);}
      else entry.gain.gain.setTargetAtTime(Math.max(0,Math.min(4,Number.isFinite(layer.gain)?layer.gain:1)),context.currentTime,0.015);
    }
    for(const [id,layer] of wanted)if(!active.has(id)&&!starting.has(id))void start(layer);
  }
  async function getWaveform(mediaId,bars=96) {
    assertActive();
    if(!Number.isSafeInteger(bars)||bars<8||bars>512)throw new RangeError("Waveform bars must be between 8 and 512.");
    const key=mediaId+":"+bars;if(waveforms.has(key))return waveforms.get(key);
    const task=(async()=>{const buffer=await decode(mediaId);if(!buffer)return null;const peaks=new Array(bars).fill(0),channels=buffer.numberOfChannels||1,length=buffer.length||0;
      for(let i=0;i<bars;i++){const from=Math.floor(i*length/bars),to=Math.max(from+1,Math.floor((i+1)*length/bars));let peak=0;
        for(let c=0;c<channels;c++){const data=buffer.getChannelData(c);for(let j=from;j<Math.min(to,length);j++)peak=Math.max(peak,Math.abs(data[j]||0));}
        peaks[i]=Math.round(Math.min(1,peak)*1000)/1000;}return peaks;})();
    waveforms.set(key,task);try{return await task;}catch(error){waveforms.delete(key);throw error;}
  }
  async function play(){assertActive();playing=true;await ctx().resume();reconcile();}
  function pause(){if(disposed)return;playing=false;stopAll();}
  function update(plan){assertActive();latestPlan=plan;reconcile();}
  async function dispose(){if(disposed)return;pause();disposed=true;buffers.clear();waveforms.clear();if(context&&context.state!=="closed"){try{await context.close();}catch{}}context=null;}
  return {play,pause,update,getWaveform,stats:()=>({activeSources:active.size,cachedBuffers:buffers.size,playing,contextState:context?.state||"uninitialized"}),dispose};
}