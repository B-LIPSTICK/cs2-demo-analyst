import test from 'node:test'
import assert from 'node:assert/strict'
import { ReplayMixer, prepareVoices, timelineClips, voiceClips } from '../src/renderer/src/components/replay/voiceClock.ts'
const players=[{name:'alpha',steamId:'11'},{name:'bravo',steamId:'22'}]
const rows=[{player:0,startTick:64,endTick:160},{player:1,startTick:74,endTick:180}]
const clips=voiceClips(rows,players,64)
test('replay audio / partial ASR cannot erase a packet prefix or tail, original clips stay intact',()=>{
 const short=voiceClips([{player:0,startTick:88,endTick:120}],players,64)
 const full=timelineClips(short,clips,64)
 assert.equal(full.length,2);assert.equal(full[0].start,64);assert.equal(full[0].end,160)
 assert.equal(full[0].cut.endSec,2.5);assert.equal(short[0].end,120)
 assert.equal(full[1].player,1);assert.equal(short[0].cut.startSec,88/64)
})
const flush=()=>new Promise(r=>setImmediate(r))
function make(){
 const handles=[],errors=[],calls=[]
 function handle(){
  const audio={currentTime:0,playbackRate:1,ended:false,readyState:4,seeking:false,started:0,paused:true,play(){this.started++;this.paused=false;return Promise.resolve()}}
  const h={audio,disposed:0,close(){h.disposed++;audio.paused=true}};handles.push(h);return h
 }
 const loader=async c=>{calls.push(c);return handle()}
 const m=new ReplayMixer(loader,e=>errors.push(e)); const pump=(t,speed=1,mute=[])=>m.update(clips,t,64,speed,new Set(mute));return {m,pump,handles,errors,calls,handle}
}
test('replay audio / packets work without transcripts, ASR timings retained, invalid actors skipped',()=>{
 assert.deepEqual(clips[0].cut,{steamId:'11',playerName:'alpha',startSec:1,endSec:2.5})
 assert.equal(voiceClips([{...rows[0],segment:{timeSec:0.98,endSec:2.49}}],players,64)[0].cut.startSec,.98)
 assert.equal(voiceClips([{...rows[0],player:7}, {...rows[0],endTick:64}],players,64).length,0)
 assert.equal(voiceClips(rows,players,0).length,0)
})
test('replay audio / look-ahead buffers without talking; overlap, mute, unmute and release',async()=>{
 const {m,pump,handles:h,calls}=make();pump(54); await flush();assert.equal(calls.length,2);assert(h.every(x=>x.audio.started===0));pump(64);assert.equal(h[0].audio.started,1);assert.equal(h[0].audio.currentTime,.06);pump(88);assert(h.every(x=>!x.audio.paused));pump(93,1,[0]);assert(h[0].audio.paused);assert(!h[1].audio.paused);pump(104);await flush();assert.equal(h[2].audio.currentTime,.685);pump(172);assert(h[2].audio.paused);assert(!h[1].audio.paused);m.stop();m.stop();assert(h.every(x=>x.disposed===1))
})
test('replay audio / change rate in place and resume same line from the demo clock',async()=>{
 const {m,pump,handles:h}=make();pump(65);await flush(); for(const x of [.25,.5,1,1.5,2,4]){pump(66,x);assert.equal(h[0].audio.playbackRate,x)}
 assert.equal(h[0].audio.started,1);m.stop();pump(69);await flush();assert.equal(h[2].audio.started,1);assert.equal(h[2].audio.currentTime,.06+5/64);m.stop()
})
test('replay audio / unresolved seek cannot play the stale clip',async()=>{
 const {handle}=make();const waiting=[];const m=new ReplayMixer(()=>new Promise(resolve=>waiting.push(resolve)),assert.fail)
 m.update([clips[0]],70,64,1,new Set());m.stop();m.update([clips[0]],92,64,1,new Set());const old=handle(),ok=handle();waiting[1](ok);await flush();waiting[0](old);await flush();assert.equal(old.disposed,1);assert.equal(old.audio.started,0);assert.equal(ok.audio.started,1);assert.equal(ok.audio.currentTime,.06+28/64);m.stop()
})
test('replay audio / missing player track never mutes the rest of the round',async()=>{
 const {handle,errors}=make();const h=handle();const m=new ReplayMixer(async c=>c.steamId==='11'?null:h,e=>errors.push(e));m.update(clips,72,64,1,new Set());await flush();m.update(clips,80,64,1,new Set());assert.deepEqual(errors,['missing']);assert.equal(h.audio.started,1);m.stop()
})
test('replay audio / no duplicate playback for overlapping transcripts from one speaker',async()=>{
 const {m,handles}=make();m.update([clips[0],{...clips[0],key:'second',start:68}],80,64,1,new Set());await flush();assert.equal(handles.length,1);m.stop()
})
test('replay audio / finish before decode and close during fetch both dispose the source',async()=>{
 const {handle}=make();for (const t of [162,201]) {const h=handle();const m=new ReplayMixer(async()=>h,assert.fail);m.update([clips[0]],110,64,1,new Set());m.update([clips[0]],t,64,1,new Set());await flush();assert.equal(h.audio.started,0);assert.equal(h.disposed,1)}
})
test('replay audio / only one extraction per id; retry after failure',async()=>{
 let count=0;globalThis.window={api:{voice:{extract:async()=>{count++;if(count===1)throw Error('busy');return 4}}}}
 try{const x=prepareVoices('aa'),y=prepareVoices('aa');assert.equal(x,y);await assert.rejects(x);assert.equal(await prepareVoices('aa'),4);assert.equal(count,2)}finally{delete globalThis.window}
})
