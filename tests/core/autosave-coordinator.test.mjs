import test from "node:test";
import assert from "node:assert/strict";
import { createProject, serializeProject } from "../../www/src/core/project-model.mjs";
import { createAutosaveCoordinator, findRecoverableSnapshot } from "../../www/src/core/autosave-coordinator.mjs";

class FakeScheduler {
  now = 0;
  nextId = 1;
  tasks = new Map();
  setTimeout(callback, delay) { const id=this.nextId++; this.tasks.set(id,{callback,at:this.now+delay}); return id; }
  clearTimeout(id) { this.tasks.delete(id); }
  async advance(ms) {
    const end=this.now+ms;
    while(true) {
      const due=[...this.tasks.entries()].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
      if(!due) break;
      const [id,task]=due; this.tasks.delete(id); this.now=task.at; await task.callback(); await Promise.resolve();
    }
    this.now=end;
  }
}
function makeHarness({debounceMs=10,checkpointMs=100,storageOverrides={}}={}) {
  const scheduler=new FakeScheduler(); let project=createProject({id:"autosave-project"}); const writes=[];
  const storage={
    async writeRecoveryAtomic(record){writes.push({kind:"recovery",...record});},
    async writeProjectAtomic(record){writes.push({kind:"project",...record});},
    ...storageOverrides,
  };
  const coordinator=createAutosaveCoordinator({
    getProject:()=>project,getProjectPath:()=>"/projects/demo.vcut",storage,scheduler,
    debounceMs,checkpointMs,now:()=>new Date(scheduler.now).toISOString(),
  });
  return {scheduler,writes,coordinator,edit(mutator){mutator(project);coordinator.markDirty();}};
}

test("debounces rapid edits into one durable save",async()=>{
  const h=makeHarness(); h.edit(p=>{p.name="First";}); await h.scheduler.advance(5);
  h.edit(p=>{p.name="Final";}); await h.scheduler.advance(9); assert.equal(h.writes.length,0);
  await h.scheduler.advance(1); assert.equal(h.writes.filter(w=>w.kind==="recovery").length,1);
  assert.equal(h.writes.filter(w=>w.kind==="project").length,1); assert.equal(h.coordinator.getState().dirty,false);
  assert.equal(JSON.parse(h.writes[0].contents).name,"Final");
});

test("safety checkpoint persists dirty work before the debounce expires",async()=>{
  const h=makeHarness({debounceMs:1000,checkpointMs:30}); h.edit(p=>{p.name="Unsaved";});
  await h.scheduler.advance(30); assert.equal(h.writes.filter(w=>w.kind==="recovery").length,1);
  assert.equal(h.coordinator.getState().dirty,false);
});

test("edits made during a write are persisted as a subsequent revision",async()=>{
  let releaseFirst; let calls=0;
  const h=makeHarness({debounceMs:5,storageOverrides:{
    writeRecoveryAtomic:async record=>{calls++; if(calls===1) await new Promise(resolve=>{releaseFirst=resolve;}); h.writes.push({kind:"recovery",...record});}
  }});
  h.edit(p=>{p.name="Revision 1";}); const pending=h.coordinator.flush(); await Promise.resolve();
  h.edit(p=>{p.name="Revision 2";}); releaseFirst(); await pending;
  assert.equal(h.coordinator.getState().dirty,false); assert.equal(h.writes.at(-1).revision,2);
  assert.equal(JSON.parse(h.writes.at(-1).contents).name,"Revision 2");
});

test("failed writes preserve dirty state for a later retry",async()=>{
  let fail=true;
  const h=makeHarness({storageOverrides:{writeRecoveryAtomic:async record=>{if(fail) throw new Error("disk full"); h.writes.push({kind:"recovery",...record});}}});
  h.edit(p=>{p.name="Keep me";}); await assert.rejects(h.coordinator.flush(),/disk full/);
  assert.equal(h.coordinator.getState().dirty,true); fail=false; await h.coordinator.flush();
  assert.equal(h.coordinator.getState().dirty,false);
});

test("recovery selects newest valid generation newer than primary",()=>{
  const contents=serializeProject(createProject({id:"recovery-project"}));
  const result=findRecoverableSnapshot({primaryRevision:2,candidates:[
    {revision:3,contents:"{broken"},{revision:2,contents},{revision:4,contents},{revision:5,contents:"{}"}
  ]});
  assert.equal(result.status,"recovery-available"); assert.equal(result.candidate.revision,4);
  assert.equal(result.candidate.project.id,"recovery-project");
});

test("recovery is not offered when no valid generation is newer",()=>{
  const contents=serializeProject(createProject({id:"same-revision"}));
  const result=findRecoverableSnapshot({primaryRevision:7,candidates:[{revision:7,contents},{revision:8,contents:"bad"}]});
  assert.equal(result.status,"no-newer-recovery");
});


test("explicit flush saves a new project even before its first edit",async()=>{
  const h=makeHarness();
  assert.equal(h.coordinator.getState().dirty,true);
  await h.coordinator.flush();
  assert.equal(h.writes.filter(w=>w.kind==="recovery").length,1);
  assert.equal(h.writes.filter(w=>w.kind==="project").length,1);
  assert.equal(h.coordinator.getState().dirty,false);
});

test("changing the project destination triggers a save without another edit",async()=>{
  const scheduler=new FakeScheduler(); let path="/projects/first.vcut";
  const project=createProject({id:"save-as-project"}); const writes=[];
  const storage={
    async writeRecoveryAtomic(record){writes.push({kind:"recovery",...record});},
    async writeProjectAtomic(record){writes.push({kind:"project",...record});},
  };
  const coordinator=createAutosaveCoordinator({
    getProject:()=>project,getProjectPath:()=>path,storage,scheduler,
    debounceMs:10,checkpointMs:100,now:()=>new Date(scheduler.now).toISOString(),
  });
  coordinator.markDirty(); await coordinator.flush();
  const initialRecoveryCount=writes.filter(w=>w.kind==="recovery").length;
  path="/projects/renamed.vcut";
  assert.equal(coordinator.getState().dirty,true);
  await coordinator.flush();
  assert.equal(writes.filter(w=>w.kind==="recovery").length,initialRecoveryCount);
  assert.equal(writes.filter(w=>w.kind==="project").length,2);
  assert.equal(writes.at(-1).path,"/projects/renamed.vcut");
  assert.equal(coordinator.getState().dirty,false);
});
