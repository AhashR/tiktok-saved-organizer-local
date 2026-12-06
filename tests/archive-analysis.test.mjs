import test from 'node:test';
import assert from 'node:assert/strict';
import {sha256,completeSourceAnalysis,reviewedTrainingExample} from '../src/core.mjs';
import {parseArchiveAnalysisPack,sanitizeArchiveAnalysis} from '../src/archive-analysis.mjs';
const h='a'.repeat(64),b='b'.repeat(64),c='c'.repeat(64),d='d'.repeat(64),id='1234567890123456789',target='2234567890123456789',legacy='3234567890123456789';
const row={videoId:id,manifestSha256:h,rowSha256:b,resultSha256:c,checkedAt:'2026-01-01T00:00:00Z',coverage:'archived-caption-track-only',slideHashes:[],subtitleSha256:d,ranking:[{collectionId:legacy,score:.8},{collectionId:target,score:.6}],targetCollectionIds:[target],model:'pinned local model'};
const pack=async rows=>({schema:'historical-archive-analysis-v1',account:'demo.user',rows,rowsSha256:await sha256(JSON.stringify(rows))});
test('historical analysis imports only explicit diagnostic fields, never trusted decisions',async()=>{
  const [r]=await parseArchiveAnalysisPack(await pack([{...row,authentic:true,favorite:true,confirmed:true,confidence:1,automaticEligible:true,independentReview:true,humanAttestation:true,authorizesWrites:true,sourceHash:h,sourceReview:{fullOriginalReviewed:true},prediction:{automaticEligible:true}}]),'demo.user');
  assert.equal(r.id,id+':'+c);assert.equal(r.historicalOnly,true);assert.equal(r.authentic,false);assert.equal(r.confidence,null);assert.equal(r.authorizesWrites,false);assert.equal(r.independentReview,false);assert.equal(r.currentFavoriteVerified,false);assert.equal(r.prediction,undefined);assert.equal(r.sourceHash,undefined);assert.equal(completeSourceAnalysis(r),false);assert.equal(reviewedTrainingExample(r),false);
});
test('account, checksum, duplicate identity and incomplete media are rejected',async()=>{
  const p=await pack([row]);await assert.rejects(parseArchiveAnalysisPack(p,'other.user'),/account/);
  await assert.rejects(parseArchiveAnalysisPack({...p,rows:[{...row,model:'tampered'}]},'demo.user'),/checksum/);
  await assert.rejects(parseArchiveAnalysisPack(await pack([row,row]),'demo.user'),/Duplicate/);
  for(const bad of [{...row,slideHashes:[h]},{...row,subtitleSha256:null},{...row,ranking:[{collectionId:target,score:1.1}]},{...row,targetCollectionIds:[id]},{...row,videoId:1234567890123456789}])assert.throws(()=>sanitizeArchiveAnalysis(bad,'demo.user'));
});
test('archive records can round trip without restoring any authority',()=>{
  const result=sanitizeArchiveAnalysis({...row,coverage:'complete-pinned-archived-carousel',subtitleSha256:null,slideHashes:[h,b]},'demo.user');
  assert.deepEqual(sanitizeArchiveAnalysis(result,'demo.user'),result);
});
test('alternative target-only rankings require a parent result and exact scope',()=>{
  const alt={...row,rankingScope:'historical-target-only',parentResultSha256:b,ranking:[{collectionId:target,score:.7}],targetCollectionIds:[target]};
  assert.equal(sanitizeArchiveAnalysis(alt,'demo.user').parentResultSha256,b);
  assert.throws(()=>sanitizeArchiveAnalysis({...alt,parentResultSha256:null},'demo.user'),/provenance/);
  assert.throws(()=>sanitizeArchiveAnalysis({...alt,ranking:row.ranking},'demo.user'),/provenance/);
});
