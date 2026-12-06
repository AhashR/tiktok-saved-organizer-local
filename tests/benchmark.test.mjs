import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBenchmark,recordBenchmarkDecision,summarizeBenchmark} from '../src/benchmark.mjs';
const c1='3334567890123456789',c2='4444567890123456789',collections=[{id:c1,name:'Cooking'},{id:c2,name:'Programming'}],model={passed:true,signature:'model',analysisKey:'key',classes:[c1,c2]};
const row=(i,patch={})=>{const id=String(7700000000000000000n+BigInt(i));return {id,url:'https://www.tiktok.com/@author'+i+'/video/'+id,creator:'author'+i,mediaType:'video',description:'Original distinct content '+i,favorite:true,authentic:true,sourceHash:'hash'+i,analysisKey:'key',analysisDepth:'full',analysisIssues:[],prediction:{collectionId:c1,confidence:.95,automaticEligible:true,modelSignature:'model'},...patch};};
const args={collections,model,limit:10,seed:'fixed',id:'benchmark',createdAt:'2026-12-06T00:00:00Z'};
test('benchmark excludes incomplete, excluded and transitive training groups and freezes predictions',async()=>{
  const a=row(1,{confirmed:true,creator:'training'}),b=row(2,{creator:'training',description:'Long shared distinct content for bridge'}),c=row(3,{description:b.description}),d=row(4),e=row(5,{creator:d.creator}),f=row(6,{analysisDepth:'text-triage'}),g=row(7,{excluded:true}),h=row(8,{mediaType:'photo',photoCoverage:{expected:2,fetched:2,analyzed:1,complete:false}}),i=row(9);
  const rows=[a,b,c,d,e,f,g,h,i];const run=await makeBenchmark({...args,rows}),repeat=await makeBenchmark({...args,rows:[...rows].reverse()});
  assert.equal(run.items.length,2);assert.deepEqual(run.items,repeat.items);assert.ok(run.items.some(x=>x.videoId===i.id));assert.equal(run.authorizesWrites,false);d.prediction.collectionId=c2;assert.equal(run.items.find(x=>x.videoId!==i.id).prediction.collectionId,c1);
});
test('blind labels are immutable, evidence-bound and require complete review',async()=>{
  const v=row(10),run=await makeBenchmark({...args,rows:[v]});
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:false},v),/entire original post/);
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:true},{...v,sourceHash:'changed'}),/changed/);
  assert.throws(()=>recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:'bad',reviewedAllContent:true},v),/frozen/);
  const next=recordBenchmarkDecision(run,v.id,{kind:'label',collectionId:c1,reviewedAllContent:true},v);assert.equal(run.items[0].decision,null);assert.throws(()=>recordBenchmarkDecision(next,v.id,{kind:'unavailable'},v),/already reviewed/);assert.equal(summarizeBenchmark(next).top1Accuracy,1);assert.equal(v.confirmed,undefined);
});
test('missing or ambiguous accepted decisions count against conservative precision',async()=>{
  const a=row(11),b=row(12),c=row(13,{prediction:{collectionId:c2,confidence:.98,modelSignature:'old',automaticEligible:true}});let run=await makeBenchmark({...args,rows:[a,b,c]});
  run=recordBenchmarkDecision(run,a.id,{kind:'label',collectionId:c1,reviewedAllContent:true},a);run=recordBenchmarkDecision(run,b.id,{kind:'unavailable'},null);run=recordBenchmarkDecision(run,c.id,{kind:'ambiguous',reviewedAllContent:true},c);const s=summarizeBenchmark(run);assert.equal(s.complete,true);assert.equal(s.scored,1);assert.equal(s.accepted,2);assert.equal(s.acceptedPrecisionConservative,.5);assert.equal(s.conservativeAccuracy,1/3);assert.equal(s.authorizesWrites,false);
});
