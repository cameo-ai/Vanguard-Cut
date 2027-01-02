import { secondsToFrames } from "../core/timebase.mjs";

/**
 * Return a project snapshot with one external video source and a timeline clip.
 * The helper is pure: browser File objects and object URLs stay in the runtime registry.
 */
export function appendVideoMediaToProject(project, media, durationSeconds, {
  sequenceId = project?.sequences?.[0]?.id,
  trackId = null,
  timelineStartFrame: requestedStartFrame = null,
  idFactory = prefix => prefix + "-" + (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2, 8)),
} = {}) {
  if (!project || !Array.isArray(project.sequences) || !Array.isArray(project.media)) {
    throw new TypeError("A valid Vanguard-Cut project is required.");
  }
  if (!media || typeof media.id !== "string" || !media.id.trim()) throw new TypeError("A media id is required.");
  if (project.media.some(item => item.id === media.id)) throw new RangeError("Media id already exists.");
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) throw new RangeError("Video duration must be positive and finite.");
  if (typeof media.sha256 !== "string" || !/^[a-f0-9]{64}$/i.test(media.sha256)) throw new TypeError("A valid SHA-256 digest is required.");

  const next = typeof structuredClone === "function"
    ? structuredClone(project)
    : JSON.parse(JSON.stringify(project));
  const sequence = next.sequences.find(item => item.id === sequenceId);
  if (!sequence) throw new RangeError("Sequence does not exist.");
  let track = trackId ? sequence.tracks.find(item => item.id === trackId && item.type === "video") : sequence.tracks.find(item => item.type === "video");
  if (trackId && !track) throw new RangeError("Target video track does not exist.");
  if (!track) {
    track = {
      id: idFactory("track"), name: "V1", type: "video",
      enabled: true, locked: false, muted: false, clips: [],
    };
    sequence.tracks.push(track);
  }
  const durationFrames = secondsToFrames(durationSeconds, next.settings.frameRate, "ceil");
  if (durationFrames < 1) throw new RangeError("Video is shorter than one timeline frame.");
  const timelineStartFrame = Number.isSafeInteger(requestedStartFrame) && requestedStartFrame >= 0
    ? requestedStartFrame
    : track.clips.reduce((end, clip) => Math.max(end, clip.timelineStartFrame + clip.durationFrames), 0);

  next.media.push({
    id: media.id,
    name: String(media.name || "Video"),
    mimeType: String(media.mimeType || "video/*"),
    size: Number.isSafeInteger(media.size) ? media.size : null,
    lastModified: Number.isFinite(media.lastModified) ? media.lastModified : null,
    source: { kind: "external-file", path: null, sha256: media.sha256.toLowerCase(), needsRelink: false },
  });
  const clipId = idFactory("clip");
  track.clips.push({
    id: clipId,
    mediaId: media.id,
    timelineStartFrame,
    sourceInFrame: 0,
    sourceOutFrame: durationFrames,
    durationFrames,
    effects: [{ type: "color-adjustment", filter: "none", brightness: 100, contrast: 100, saturation: 100 }],
  });
  return { project: next, mediaId: media.id, clipId, trackId: track.id, durationFrames, timelineStartFrame };
}

/** Resolve duration metadata without taking ownership of the registry's object URL. */
export function readBrowserVideoDuration(url, {
  documentRef = globalThis.document,
  timeoutMs = 45000,
} = {}) {
  // Used once, for the file the main player has just read.
  const known = globalThis.vanguardNextDuration;
  globalThis.vanguardNextDuration = undefined;
  if (known > 0) return Promise.resolve(known);
  if (typeof url !== "string" || !url) return Promise.reject(new TypeError("A media URL is required."));
  if (!documentRef?.createElement) return Promise.reject(new TypeError("A browser document is required."));
  const video = documentRef.createElement("video");
  video.preload = "metadata";
  // A detached element can stall on some files in Electron, so keep it in the page while loading.
  if (video.style) video.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none";
  documentRef.body?.append?.(video);
  video.muted = true;
  return new Promise((resolve, reject) => {
    let timer;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeEventListener("loadedmetadata", onReady);
      video.removeEventListener("error", onError);
      video.removeAttribute("src");
      video.load?.();
      video.remove?.();
    };
    const onReady = () => {
      const duration = video.duration;
      cleanup();
      if (Number.isFinite(duration) && duration > 0) resolve(duration);
      else reject(new Error("Video duration is unavailable."));
    };
    const onError = () => { cleanup(); reject(new Error("The selected video could not be read.")); };
    video.addEventListener("loadedmetadata", onReady, { once: true });
    video.addEventListener("error", onError, { once: true });
    timer = setTimeout(() => { cleanup(); reject(new Error("Timed out reading video metadata.")); }, timeoutMs);
    video.src = url;
    video.load?.();
  });
}

/** Append an imported audio file as a distinct sequential clip on an audio track. */
export function appendAudioMediaToProject(project, media, durationSeconds, {
  sequenceId=project?.sequences?.[0]?.id,
  idFactory=prefix=>prefix+"-"+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+Math.random().toString(36).slice(2,8)),
}={}) {
  if(!project||!Array.isArray(project.sequences)||!Array.isArray(project.media))throw new TypeError("A valid Vanguard-Cut project is required.");
  if(!media||typeof media.id!=="string"||!media.id.trim())throw new TypeError("A media id is required.");
  if(project.media.some(x=>x.id===media.id))throw new RangeError("Media id already exists.");
  if(!Number.isFinite(durationSeconds)||durationSeconds<=0)throw new RangeError("Audio duration must be positive and finite.");
  if(typeof media.sha256!=="string"||! /^[a-f0-9]{64}$/i.test(media.sha256))throw new TypeError("A valid SHA-256 digest is required.");
  const next=typeof structuredClone==="function"?structuredClone(project):JSON.parse(JSON.stringify(project));
  const sequence=next.sequences.find(x=>x.id===sequenceId);if(!sequence)throw new RangeError("Sequence does not exist.");
  // A1 keeps the videos' own sound; imported audio gets a separate track.
  const videoIds=new Set(next.media.filter(x=>String(x.mimeType).startsWith("video/")).map(x=>x.id));
  const audioTracks=sequence.tracks.filter(x=>x.type==="audio");
  let track=audioTracks.find(x=>x.name!=="A1"&&!x.locked&&x.enabled!==false&&!x.clips.some(clip=>videoIds.has(clip.mediaId)));
  const addTrack=name=>{const added={id:idFactory("track"),name,type:"audio",enabled:true,locked:false,muted:false,clips:[]};const last=sequence.tracks.map(x=>x.type).lastIndexOf("audio");sequence.tracks.splice(last<0?sequence.tracks.length:last+1,0,added);return added;};
  if(!audioTracks.length)addTrack("A1");
  if(!track){let number=2;while(sequence.tracks.some(x=>x.name==="A"+number))number+=1;track=addTrack("A"+number);}
  const durationFrames=secondsToFrames(durationSeconds,next.settings.frameRate,"ceil");
  if(durationFrames<1)throw new RangeError("Audio is shorter than one timeline frame.");
  const timelineStartFrame=track.clips.reduce((end,x)=>Math.max(end,x.timelineStartFrame+x.durationFrames),0);
  next.media.push({id:media.id,name:String(media.name||"Audio"),mimeType:String(media.mimeType||"audio/*"),size:Number.isSafeInteger(media.size)?media.size:null,lastModified:Number.isFinite(media.lastModified)?media.lastModified:null,source:{kind:"external-file",path:null,sha256:media.sha256.toLowerCase(),needsRelink:false}});
  const clipId=idFactory("clip");
  track.clips.push({id:clipId,mediaId:media.id,timelineStartFrame,sourceInFrame:0,sourceOutFrame:durationFrames,durationFrames,gain:1,muted:false});
  return {project:next,mediaId:media.id,clipId,trackId:track.id,durationFrames,timelineStartFrame};
}

/** Read audio duration metadata without retaining the temporary audio element. */
export function readBrowserAudioDuration(url,{documentRef=globalThis.document,timeoutMs=15000}={}) {
  if(typeof url!=="string"||!url)return Promise.reject(new TypeError("A media URL is required."));
  if(!documentRef?.createElement)return Promise.reject(new TypeError("A browser document is required."));
  const audio=documentRef.createElement("audio");audio.preload="metadata";
  return new Promise((resolve,reject)=>{
    let timer;
    const cleanup=()=>{clearTimeout(timer);audio.removeEventListener("loadedmetadata",ready);audio.removeEventListener("error",fail);audio.removeAttribute("src");audio.load?.();};
    const ready=()=>{const duration=audio.duration;cleanup();if(Number.isFinite(duration)&&duration>0)resolve(duration);else reject(new Error("Audio duration is unavailable."));};
    const fail=()=>{cleanup();reject(new Error("The selected audio could not be read."));};
    audio.addEventListener("loadedmetadata",ready,{once:true});audio.addEventListener("error",fail,{once:true});
    timer=setTimeout(()=>{cleanup();reject(new Error("Timed out reading audio metadata."));},timeoutMs);audio.src=url;audio.load?.();
  });
}

/** Append Android document-provider media while keeping its persistent URI in the project. */
export function appendAndroidVideoMediaToProject(project, media, durationSeconds, options = {}) {
  if (typeof media?.uri !== "string" || !/^content:\/\//i.test(media.uri)) {
    throw new TypeError("A persistent Android content:// media URI is required.");
  }
  const result = appendVideoMediaToProject(project, media, durationSeconds, options);
  const stored = result.project.media.find(item => item.id === media.id);
  stored.source = {
    kind: "android-content-uri",
    uri: media.uri,
    sha256: media.sha256.toLowerCase(),
    needsRelink: false,
  };
  return result;
}

export function appendAndroidAudioMediaToProject(project, media, durationSeconds, options = {}) {
  if (typeof media?.uri !== "string" || !/^content:\/\//i.test(media.uri)) {
    throw new TypeError("A persistent Android content:// media URI is required.");
  }
  const result = appendAudioMediaToProject(project, media, durationSeconds, options);
  const stored = result.project.media.find(item => item.id === media.id);
  stored.source = {
    kind: "android-content-uri",
    uri: media.uri,
    sha256: media.sha256.toLowerCase(),
    needsRelink: false,
  };
  return result;
}

