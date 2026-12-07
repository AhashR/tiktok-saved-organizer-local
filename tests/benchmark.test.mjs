import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBenchmark,recordBenchmarkDecision,summarizeBenchmark,collectBlindLabels} from '../src/benchmark.mjs';
const c1='3334567890123456789',c2='4444567890123456789',collections=[{id:c1,name:'Cooking'},{id:c2,name:'Programming'}],model={validationVersion:3,passed:true,signature:'model',analysisKey:'key',classes:[c1,c2]};
const row=(i,patch={})=>{const id=String(7700000000000000000n+BigInt(i));return {id,url:'https://www.tiktok.com/@author'+i+'/video/'+id,creator:'author'+i,mediaType:'video',description:'Original distinct content '+i,favorite:true,authentic:true,sourceHash:'hash'+i,analysisKey:'key',analysisDepth:'full',analysisIssues:[],videoCoverage:{expectedFrames:4,capturedFrames:4,analyzedFrames:4,mediaDownloaded:true,audioEvidence:'native-captions',complete:true},prediction:{sourceHash:'hash'+i,collectionId:c1,confidence:.95,automaticEligible:true,modelSignature:'model'},...patch};};
const args={collections,model,limit:10,seed:'fixed',id:'benchmark',createdAt:'2026-12-06T00:00:00Z'};
test('new blind benchmarks exclude obsolete full-analysis keys',async()=>{
  const fresh=row(101,{analysisKey:'fresh'}),stale=row(102,{analysisKey:'old'});
  const run=await makeBenchmark({...args,rows:[fresh,stale],currentAnalysisKey:'fresh'});
  assert.deepEqual(run.items.map(i=>i.videoId),[fresh.id]);
  await assert.rejects(makeBenchmark({...args,rows:[stale],currentAnalysisKey:'fresh'}),/No eligible/);
});
test('benchmark excludes incomplete, excluded and transitive training groups and freezes predictions',async()=>{
  const a=row(1,{confirmed:true,creator:'training'}),b=row(2,{creator:'training',description:'Long shared distinct content for bridge'}),c=row(3,{description:b.description}),d=row(4),e=row(5,{creator:d.creator}),f=row(6,{analysisDepth:'text-triage'}),g=row(7,{excluded:true}),h=row(8,{mediaType:'photo',photoCoverage:{expected:2,fetched:2,analyzed:1,complete:false}}),i=row(9);
  const rows=[a,b,c,d,e,f,g,h,i];const run=await makeBenchmark({...args,rows}),repeat=await makeBenchmark({...args,rows:[...rows].reverse()});
  assert.equal(run.items.length,2);assert.deepEqual(run.items,repeat.items);assert.ok(run.items.some(x=>x.videoId===i.id));assert.equal(run.authorizesWrites,false);d.prediction.collectionId=c2;assert.equal(run.items.find(x=>x.videoId!==i.id).prediction.collectionId,c1);
});
test('blind labels are immutable, evidence-bound and require complete review',async()=>{
  const v=row(10),run=await makeBenchmark({...args,rows:[v]});
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:false},v),/entire original post/);
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:true},{...v,sourceHash:'changed'}),/changed/);
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:'bad',reviewedAllContent:true,reviewedWithoutPrediction:true},v),/frozen/);
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:true},v),/without consulting/);
  const next=recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:true,reviewedWithoutPrediction:true},v);assert.equal(run.items[0].decision,null);assert.throws(()=>recordBenchmarkDecision(next,v.id,{kind:'unavailable'},v),/already reviewed/);assert.equal(summarizeBenchmark(next).top1Accuracy,1);assert.equal(v.confirmed,undefined);
});
test('missing or ambiguous accepted decisions count against conservative precision',async()=>{
  const a=row(11),b=row(12),c=row(13,{prediction:{collectionId:c2,confidence:.98,modelSignature:'old',automaticEligible:true}});let run=await makeBenchmark({...args,rows:[a,b,c]});
  run=recordBenchmarkDecision(run,a.id,{kind:'label',collectionId:c1,reviewedAllContent:true,reviewedWithoutPrediction:true},a);run=recordBenchmarkDecision(run,b.id,{kind:'unavailable'},null);run=recordBenchmarkDecision(run,c.id,{kind:'ambiguous',reviewedAllContent:true,reviewedWithoutPrediction:true},c);const s=summarizeBenchmark(run);assert.equal(s.complete,true);assert.equal(s.scored,1);assert.equal(s.accepted,2);assert.equal(s.acceptedPrecisionConservative,.5);assert.equal(s.conservativeAccuracy,1/3);assert.equal(s.authorizesWrites,false);
});
test('only completed current-account blind decisions are eligible; stale and conflicting labels remain reserved',async()=>{const v=row(14),run={...await makeBenchmark({...args,rows:[v]}),account:'demo.user'},decision={kind:'label',collectionId:c1,reviewedAllContent:true,reviewedWithoutPrediction:true};const done=recordBenchmarkDecision(run,v.id,decision,v);assert.equal(collectBlindLabels([run],[v],'demo.user')[0].kind,'reserved');assert.equal(collectBlindLabels([done],[v],'demo.user')[0].kind,'label');assert.equal(collectBlindLabels([done],[{...v,sourceHash:'new'}],'demo.user')[0].kind,'reserved');assert.deepEqual(collectBlindLabels([done],[v],'another.user'),[]);assert.deepEqual(collectBlindLabels([{...done,historicalOnly:true}],[v],'demo.user'),[]);const disagree=recordBenchmarkDecision({...run,id:'other'},v.id,{...decision,collectionId:c2},v);assert.equal(collectBlindLabels([done,disagree],[v],'demo.user')[0].kind,'reserved');await assert.rejects(makeBenchmark({...args,rows:[v],excludedIds:[v.id]}),/No eligible/);});
