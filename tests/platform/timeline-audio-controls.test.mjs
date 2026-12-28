import test from "node:test";import assert from "node:assert/strict";
import {createProject} from "../../www/src/core/project-model.mjs";
import {createEditorState,EditorHistory} from "../../www/src/core/editor-state.mjs";
import {createTimelineRenderPlan} from "../../www/src/core/timeline-playback.mjs";
function fixture(){const p=createProject();const track=p.sequences[0].tracks.find(x=>x.type==="audio");track.clips.push({id:"audio-1",mediaId:"media-1",timelineStartFrame:0,sourceInFrame:0,sourceOutFrame:300,durationFrames:300,gain:.8,fadeInSeconds:1,fadeOutSeconds:2});return {p,track};}
test("calculates fade-in and fade-out envelopes",()=>{const {p}=fixture();assert.equal(createTimelineRenderPlan(p,0).audioLayers[0].gain,0);assert.ok(Math.abs(createTimelineRenderPlan(p,15).audioLayers[0].gain-.4)<.001);assert.equal(createTimelineRenderPlan(p,30).audioLayers[0].gain,.8);assert.equal(createTimelineRenderPlan(p,240).audioLayers[0].gain,.8);assert.ok(Math.abs(createTimelineRenderPlan(p,299).audioLayers[0].gain-(.8/60))<.001);});
test("audio controls are undoable and validate gain",()=>{const {p,track}=fixture(),h=new EditorHistory(createEditorState(p));h.execute({type:"set-audio-clip",trackId:track.id,clipId:"audio-1",gain:1.25,fadeInSeconds:.5,fadeOutSeconds:1.5});let c=h.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0];assert.equal(c.gain,1.25);h.undo();c=h.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0];assert.equal(c.gain,.8);assert.throws(()=>h.execute({type:"set-audio-clip",trackId:track.id,clipId:"audio-1",gain:5}),/between 0 and 4/);});

test("audio track mute, solo, gain and pan are undoable and validated",()=>{
 const {p,track}=fixture();const second={...structuredClone(track),id:"audio-track-2",name:"A2",clips:[]};p.sequences[0].tracks.push(second);
 const history=new EditorHistory(createEditorState(p));
 history.execute({type:"set-audio-track",trackId:track.id,muted:true,solo:true,gain:1.5,pan:-.35});
 let changed=history.state.project.sequences[0].tracks.find(x=>x.id===track.id);
 assert.equal(changed.muted,true);assert.equal(changed.solo,true);assert.equal(changed.gain,1.5);assert.equal(changed.pan,-.35);
 history.undo();changed=history.state.project.sequences[0].tracks.find(x=>x.id===track.id);
 assert.equal(changed.muted,false);assert.equal(changed.solo,false);assert.equal(changed.gain,1);assert.equal(changed.pan,0);
 history.redo();assert.equal(history.state.project.sequences[0].tracks.find(x=>x.id===track.id).pan,-.35);
 assert.throws(()=>history.execute({type:"set-audio-track",trackId:track.id,gain:4.1}),/between 0 and 4/);
 assert.throws(()=>history.execute({type:"set-audio-track",trackId:track.id,pan:1.1}),/between -1 and 1/);
 assert.throws(()=>history.execute({type:"set-audio-track",trackId:track.id,solo:"yes"}),/boolean/);
});
test("solo isolates one audio track and track controls enter the render plan",()=>{
 const {p,track}=fixture();track.gain=1.75;track.pan=.4;
 const other={...structuredClone(track),id:"audio-track-2",name:"A2",solo:true,clips:[{...track.clips[0],id:"audio-2"}]};
 track.solo=false;p.sequences[0].tracks.push(other);
 let plan=createTimelineRenderPlan(p,30);
 assert.deepEqual(plan.audioLayers.map(x=>x.clipId),["audio-2"]);
 assert.equal(plan.audioLayers[0].trackGain,1.75);assert.equal(plan.audioLayers[0].pan,.4);
 other.muted=true;plan=createTimelineRenderPlan(p,30);assert.deepEqual(plan.audioLayers.map(x=>x.clipId),["audio-1"]);
 other.muted=false;other.solo=false;track.muted=true;plan=createTimelineRenderPlan(p,30);assert.equal(plan.audioLayers.length,1);assert.equal(plan.audioLayers[0].clipId,"audio-2");
});

test("audio automation keyframes interpolate and are reversible",()=>{
 const {p,track}=fixture(),history=new EditorHistory(createEditorState(p));
 history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationGain:[{frame:0,value:0},{frame:60,value:2}],automationPan:[{frame:0,value:-1},{frame:60,value:1}]});
 let clip=history.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0];
 assert.deepEqual(clip.automationGain,[{frame:0,value:0},{frame:60,value:2}]);assert.deepEqual(clip.automationPan,[{frame:0,value:-1},{frame:60,value:1}]);
 history.undo();clip=history.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0];assert.deepEqual(clip.automationGain,[]);
 history.redo();clip=history.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0];assert.equal(clip.automationPan[1].value,1);
 assert.throws(()=>history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationGain:[{frame:60,value:1},{frame:30,value:2}]}),/ascending/);
 assert.throws(()=>history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationPan:[{frame:0,value:2}]}),/between -1 and 1/);
 assert.throws(()=>history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationGain:[{frame:301,value:1}]}),/inside the clip/);
});
test("render plan evaluates audio gain and pan keyframes on exact timeline frames",()=>{
 const {p,track}=fixture(),clip=track.clips[0];clip.automationGain=[{frame:0,value:0},{frame:60,value:2}];clip.automationPan=[{frame:0,value:-1},{frame:60,value:1}];
 const first=createTimelineRenderPlan(p,0).audioLayers[0],middle=createTimelineRenderPlan(p,30).audioLayers[0],last=createTimelineRenderPlan(p,60).audioLayers[0];
 assert.equal(first.gain,0);assert.equal(first.clipPan,-1);assert.ok(Math.abs(middle.gain-.8)<.001);assert.equal(middle.clipPan,0);assert.ok(Math.abs(last.gain-1.6)<.001);assert.equal(last.clipPan,1);
});


test("Bézier automation evaluates smooth cubic segments while linear stays the default",()=>{
 const {p,track}=fixture(),clip=track.clips[0];
 clip.automationGain=[{frame:0,value:0,interpolation:"bezier",outTangent:{frame:0,value:1}},{frame:60,value:1,inTangent:{frame:60,value:1}}];
 const middle=createTimelineRenderPlan(p,30).audioLayers[0].gain;
 assert.ok(Math.abs(middle-.7)<.01);
 clip.automationGain=[{frame:0,value:0},{frame:60,value:1}];
 assert.ok(Math.abs(createTimelineRenderPlan(p,30).audioLayers[0].gain-.4)<.001);
});
test("Bézier tangents survive undoable automation edits and project serialization",()=>{
 const {p,track}=fixture(),history=new EditorHistory(createEditorState(p));
 const points=[{frame:0,value:0,interpolation:"bezier",outTangent:{frame:10,value:1}},{frame:60,value:2,inTangent:{frame:50,value:1.5}}];
 history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationGain:points});
 const saved=history.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0].automationGain;
 assert.deepEqual(saved,points);
 history.undo();history.redo();
 assert.deepEqual(history.state.project.sequences[0].tracks.find(x=>x.id===track.id).clips[0].automationGain,points);
});
test("rejects Bézier tangents that cross or leave their segment",()=>{
 const {p,track}=fixture(),history=new EditorHistory(createEditorState(p));
 assert.throws(()=>history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationGain:[
  {frame:0,value:0,interpolation:"bezier",outTangent:{frame:55,value:1}},
  {frame:60,value:1,inTangent:{frame:20,value:.5}}
 ]}),/ordered inside their segment/);
 assert.throws(()=>history.execute({type:"set-audio-automation",trackId:track.id,clipId:"audio-1",automationGain:[
  {frame:0,value:0,interpolation:"bezier",outTangent:{frame:5,value:5}},
  {frame:60,value:1}
 ]}),/stay inside the clip and automation range/);
});