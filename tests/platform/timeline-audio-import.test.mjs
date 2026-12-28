import test from "node:test";
import assert from "node:assert/strict";
import { createProject } from "../../www/src/core/project-model.mjs";
import { appendAudioMediaToProject } from "../../www/src/platform/timeline-media-import.mjs";
const digest="b".repeat(64);let n=0;const ids=p=>p+"-"+(++n);
test("appends imported audio clips sequentially without mutating the source project",()=>{
 const project=createProject({frameRate:{numerator:30000,denominator:1001}});
 const first=appendAudioMediaToProject(project,{id:"a1",name:"music.mp3",sha256:digest},2.5,{idFactory:ids});
 const second=appendAudioMediaToProject(first.project,{id:"a2",name:"voice.wav",sha256:digest},1.25,{idFactory:ids});
 const track=second.project.sequences[0].tracks.find(x=>x.type==="audio");
 assert.equal(track.clips.length,2);assert.equal(track.clips[1].timelineStartFrame,first.durationFrames);
 assert.equal(track.clips[0].gain,1);assert.equal(second.project.media.length,2);assert.equal(project.media.length,0);
});
test("rejects invalid audio duration and SHA-256",()=>{
 const project=createProject(),media={id:"a1",sha256:digest};
 assert.throws(()=>appendAudioMediaToProject(project,media,0),/duration/);
 assert.throws(()=>appendAudioMediaToProject(project,{...media,sha256:"bad"},1),/SHA-256/);
});
