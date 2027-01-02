import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import { appendAudioMediaToProject } from "../../www/src/platform/timeline-media-import.mjs";
const digest="b".repeat(64);let n=0;const ids=p=>p+"-"+(++n);
test("appends imported audio clips sequentially without mutating the source project",()=>{
 const project=createProject({frameRate:{numerator:30000,denominator:1001}});
 const first=appendAudioMediaToProject(project,{id:"a1",name:"music.mp3",sha256:digest},2.5,{idFactory:ids});
 const second=appendAudioMediaToProject(first.project,{id:"a2",name:"voice.wav",sha256:digest},1.25,{idFactory:ids});
 const track=second.project.sequences[0].tracks.find(x=>x.name==="A2");
 assert.equal(track.clips.length,2);assert.equal(track.clips[1].timelineStartFrame,first.durationFrames);
 assert.equal(track.clips[0].gain,1);assert.equal(second.project.media.length,2);assert.equal(project.media.length,0);
});
test("rejects invalid audio duration and SHA-256",()=>{
 const project=createProject(),media={id:"a1",sha256:digest};
 assert.throws(()=>appendAudioMediaToProject(project,media,0),/duration/);
 assert.throws(()=>appendAudioMediaToProject(project,{...media,sha256:"bad"},1),/SHA-256/);
});
test("keeps imported audio off the track that holds the video's sound",()=>{
 const project=createProject();
 project.media.push({id:"v",name:"clip.mp4",mimeType:"video/mp4"});
 project.sequences[0].tracks.find(x=>x.type==="audio").clips.push({id:"c",mediaId:"v",timelineStartFrame:0,durationFrames:300});
 const result=appendAudioMediaToProject(project,{id:"a1",name:"voice.mp3",sha256:digest},2,{idFactory:ids});
 const [a1,a2]=result.project.sequences[0].tracks.filter(x=>x.type==="audio");
 assert.equal(a1.clips.length,1);assert.equal(a2.name,"A2");assert.equal(result.timelineStartFrame,0);assert.equal(result.trackId,a2.id);
});
