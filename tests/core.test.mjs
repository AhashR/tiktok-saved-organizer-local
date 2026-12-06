import test from 'node:test';
import assert from 'node:assert/strict';
import {videoLink,collectionLink,parseLegacy,parseScopeExclusions,parsePhotoDecisionPlan,parseLegacyJournal,inventoryStatus,exactAddition,placementGate,rank,predict,validateModel,groupedSplit,wilsonLower,modelSignature} from '../src/core.mjs';
import {manualPlacementGate,executeSingleAddition,NATIVE_WRITE_RELEASED} from '../src/placement.mjs';
import {createEvidenceArchive} from '../src/archive.mjs';
import {unzipSync,strFromU8} from 'fflate';
const a='demo.user',id='1234567890123456789',id2='2234567890123456789',col='3334567890123456789',col2='4444567890123456789';
const now=new Date().toISOString();
const cards=[{id:col,name:'Programming',count:1},{id:col2,name:'Cooking',count:2}];
const inventory={account:a,ownProfile:true,cards,api:cards,apiTotal:2,reported:2,complete:true,checkedAt:now};
const before={account:a,collectionId:col,ids:[id2],complete:true};
const after={...before,ids:[id2,id]};
const video={id,url:'https://www.tiktok.com/@demo/video/'+id,favorite:true,authentic:true,confirmed:true,label:col,sourceHash:'abc'};
const target={id:col,name:'Programming'};
const prediction={collectionId:col,confidence:.95,modelSignature:'s'};
const model={passed:true,signature:'s',classes:[col]};
const gate={snapshot:inventory,account:a,video,collection:target,prediction,model,journal:[],authorization:true};
test('numeric TikTok IDs are never converted to unsafe numbers',()=>{assert.equal(videoLink('https://www.tiktok.com/@creator/video/'+id+'?token=redacted').id,id);assert.equal(videoLink('https://www.tiktok.com/@creator/photo/'+id).mediaType,'photo');assert.equal(videoLink('https://www.tiktokv.com/share/video/'+id+'/').id,id);});
test('rejects spoofed, private-credential or noncanonical URLs',()=>{for(const u of ['https://tiktok.com.evil.example/@x/video/'+id,'http://www.tiktok.com/@x/video/'+id,'https://u:p@www.tiktok.com/@x/video/'+id,'https://www.tiktok.com:444/@x/video/'+id,'https://www.tiktok.com/@x/video/abc'])assert.equal(videoLink(u),null);});
test('collection route is account-scoped',()=>{assert.equal(collectionLink('https://www.tiktok.com/@demo.user/collection/Programming-'+col).id,col);assert.equal(collectionLink('https://evil.example/@demo.user/collection/Programming-'+col),null);});
test('legacy import does not treat an existing classification as approved',()=>{const r=parseLegacy([{id,url:video.url,collection:'Programming',status:'classified',confidence:1,confirmed:true,token:'secret'}]);assert.equal(r[0].legacySuggestion,'Programming');assert.equal(r[0].favorite,false);assert.equal(r[0].authentic,false);assert.equal(r[0].confidence,undefined);assert.equal(r[0].token,undefined);});
test('previous Organizer videos.json keyed by ID migrates without trusting historical AI labels',()=>{
  const data={version:1,categories:['Programming'],videos:{[id]:{id,url:video.url,description:'Python tutorial',transcript:'Code example',collection:'Programming',status:'classified',confidence:.98,classificationHistory:[{status:'classified'}],manualReview:{approved:true},sourceHash:'historical-hash'}}};
  const r=parseLegacy(data);assert.equal(r.length,1);assert.equal(r[0].legacySuggestion,'Programming');assert.equal(r[0].legacyStatus,'classified');assert.equal(r[0].legacyConfidence,.98);assert.equal(r[0].legacyRecord.classificationHistory.length,1);assert.equal(r[0].favorite,false);assert.equal(r[0].authentic,false);assert.equal(r[0].confirmed,false);assert.equal(r[0].status,'review');
});
test('scope exclusions preserve historical authorization but cannot authorize a TikTok write',()=>{
  const r=parseScopeExclusions({originalCount:3,activeCount:2,excludedCount:1,records:[{id,url:video.url,disposition:'excluded_by_user_unavailable',nativeEvidence:{status:10231}}]});
  assert.equal(r.records.length,1);assert.equal(r.records[0].id,id);assert.equal(r.authorization,false);assert.equal(r.records[0].record.nativeEvidence.status,10231);
  assert.throws(()=>parseScopeExclusions({originalCount:3,activeCount:1,excludedCount:1,records:[{id,url:video.url,disposition:'x'}]}));
});
test('historical photo decisions remain read-only and unapproved for new actions',()=>{
  const r=parsePhotoDecisionPlan({schemaVersion:1,scope:'exact-native-photo-review-v1',expectedTotal:1,expectedSeedCount:2173,rows:[{id,url:'https://www.tiktok.com/@demo/photo/'+id,imageCount:6,reviewerApproved:true,fullCarouselReviewed:true,confidence:.95,reason:'historical decision'}]});
  assert.equal(r.rows.length,1);assert.equal(r.rows[0].reviewerApproved,true);assert.equal(r.rows[0].historicalOnly,true);assert.equal(r.rows[0].authorization,false);assert.equal(r.rows[0].nativeWritePerformed,false);
});
test('previous verified, uncertain and reconciled operations are retained as history only',()=>{
  const r=parseLegacyJournal({version:1,operations:{a:{id:'a',ids:[id],collection:'Programming',status:'verified',beforeCount:3,afterCount:4},b:{id:'b',ids:[id2],collection:'Cooking',status:'uncertain'},c:{id:'c',ids:[col],collection:'Other',status:'reconciled'}},videos:{[id]:{collection:'Programming'}},exceptions:{x:{reason:'historical'}},currentNativeMembershipAudit:{complete:true}});
  assert.deepEqual(r.summary,{operations:3,verified:1,uncertain:1,reconciled:1,videoRecords:1,exceptions:1});assert.equal(r.operations[0].historicalOnly,true);assert.equal(r.authorization,false);assert.equal(r.nativeWritePerformed,false);assert.equal(r.audits.currentNativeMembershipAudit.complete,true);
});
test('historical writeback journal blocks repeating the exact video/collection pair only',()=>{
  const legacy=[{videoIds:[id],collection:'Programming',status:'verified'}];
  assert.equal(manualPlacementGate({...gate,legacyJournal:legacy}).ok,false);
  assert.equal(manualPlacementGate({...gate,video:{...video,label:col2},collection:{id:col2,name:'Cooking'},legacyJournal:legacy}).ok,true);
});
test('native evidence ZIP preserves original bytes and hashes without exporting signed URLs',()=>{
  const bytes=new Uint8Array([1,2,3,4]),pack=createEvidenceArchive([{id,creator:'demo',mediaType:'photo',description:'test',captionText:'hello',captionHash:'abc',slides:[{name:'slide-01.jpg',bytes,sha256:'hash'}],cover:null,sourceUrl:'https://www.tiktok.com/@demo/photo/'+id}]);
  const files=unzipSync(pack);assert.deepEqual([...files['videos/'+id+'/photos/slide-01.jpg']],[1,2,3,4]);assert.equal(strFromU8(files['videos/'+id+'/captions.txt']),'hello');assert.ok(!strFromU8(files['videos/'+id+'/metadata.json']).includes('signed'));
});
test('native evidence metadata is allow-listed and never serializes media/CDN URLs',()=>{
  const pack=createEvidenceArchive([{id,creator:'demo',description:'test',mediaType:'photo',photoCount:1,sourceUrl:'https://www.tiktok.com/@demo/photo/'+id,imageUrls:['https://cdn.example/signed?token=secret'],captionTracks:[{url:'https://cdn.example/subtitle?token=secret'}],slides:[],cover:null}]);
  const files=unzipSync(pack),meta=JSON.parse(strFromU8(files['videos/'+id+'/metadata.json']));
  assert.equal(meta.sourceUrl,'https://www.tiktok.com/@demo/photo/'+id);
  assert.equal('imageUrls' in meta,false);assert.equal('captionTracks' in meta,false);
  assert.ok(!JSON.stringify(meta).includes('secret'));
});
test('collection mismatch, missing account, expired snapshot and false completion block',()=>{assert.equal(inventoryStatus(inventory,a).ok,true);for(const x of [{...inventory,reported:3},{...inventory,api:[cards[0]]},{...inventory,ownProfile:false},{...inventory,api:[cards[0],{...cards[1],count:3}]},{...inventory,checkedAt:'2000-01-01T00:00:00Z'},{...inventory,complete:false}])assert.equal(inventoryStatus(x,a).ok,false);assert.equal(inventoryStatus(inventory,'other').ok,false);});
test('exact membership addition verifies every earlier ID and excludes duplicates',()=>{assert.equal(exactAddition(before,after,id),true);assert.equal(exactAddition(before,{...after,ids:[id]},id),false);assert.equal(exactAddition(before,{...after,ids:[id2,id,id]},id),false);assert.equal(exactAddition(before,{...after,account:'other'},id),false);assert.equal(exactAddition(before,{...after,complete:false},id),false);});
test('automatic gate requires independent model, confidence, evidence, inventory and authorization',()=>{assert.equal(placementGate(gate).ok,true);for(const patch of [{authorization:false},{video:{...video,favorite:false}},{video:{...video,authentic:false}},{prediction:{...prediction,confidence:.899}},{prediction:{...prediction,modelSignature:'old'}},{model:{...model,passed:false}},{journal:[{status:'uncertain'}]},{journal:[{status:'verified_history',videoId:id,collectionId:col}]}])assert.equal(placementGate({...gate,...patch}).ok,false);});
test('manual preparation requires an authentic explicitly confirmed label',()=>{assert.equal(manualPlacementGate(gate).ok,true);assert.equal(manualPlacementGate({...gate,video:{...video,confirmed:false}}).ok,false);assert.equal(manualPlacementGate({...gate,journal:[{status:'reserved'}]}).ok,false);});
test('ranking distinguishes text semantics but does not invent confidence',()=>{const profiles=[{id:col,name:'Programming',embedding:[1,0]},{id:col2,name:'Cooking',embedding:[0,1]}],v={...video,description:'programming in Python',embedding:[1,0]};assert.equal(rank(v,profiles)[0].collectionId,col);const p=predict(v,profiles,[],null,'sig');assert.equal(p.confidence,null);assert.equal(p.automaticEligible,false);assert.equal(rank({id},profiles).length,0);});
test('duplicate captions and same creator cannot leak across evaluation splits',()=>{const rows=[{id:'10000001',description:'Identical tutorial about Python'},{id:'10000002',description:'Identical tutorial about Python'},{id:'10000003',creator:'same',description:'A different tutorial'},{id:'10000004',creator:'same',description:'Yet another'}];const split=groupedSplit(rows);const name=id=>Object.keys(split).find(k=>split[k].some(x=>x.id===id));assert.equal(name('10000001'),name('10000002'));assert.equal(name('10000003'),name('10000004'));});
test('small or unconfirmed data cannot unlock automatic classification',async()=>{const p=[{id:col,name:'Programming',embedding:[1,0]},{id:col2,name:'Cooking',embedding:[0,1]}],v=[{...video,confirmed:false,description:'Python',embedding:[1,0],analysisKey:'key'}];const signature=await modelSignature(p,v);const m=validateModel(v,p,signature,'key');assert.equal(m.passed,false);assert.equal(m.test.total,0);assert.equal(wilsonLower(2,2)<.9,true);});
test('preview never invokes a native write adapter',async()=>{assert.equal(NATIVE_WRITE_RELEASED,false);let sent=0;await assert.rejects(executeSingleAddition({...gate,readMembers:async()=>before,sendOne:async()=>sent++,storage:{list:async()=>[],put:async()=>{}}}),/not released/);assert.equal(sent,0);});
test('future adapter contract journals before exactly one POST, independently verifies and never retries',async()=>{const records=[],calls=[];let reads=0;const r=await executeSingleAddition({...gate,releaseEnabled:true,storage:{list:async()=>[],put:async x=>{records.push(x);calls.push(x.status);}},readMembers:async()=>reads++?after:before,sendOne:async x=>{assert.equal(x.videoId,id);assert.equal(x.collectionId,col);calls.push('POST');}});assert.equal(r.status,'verified');assert.deepEqual(calls,['reserved','POST','verified']);assert.equal(reads,2);});
test('failed or ambiguous readback remains uncertain even with success response',async()=>{let sent=0,reads=0;const records=[];const r=await executeSingleAddition({...gate,releaseEnabled:true,storage:{list:async()=>[],put:async x=>records.push(x)},readMembers:async()=>reads++?{...after,ids:[id]}:before,sendOne:async()=>{sent++;return {ok:true};}});assert.equal(sent,1);assert.equal(r.status,'uncertain');await assert.rejects(executeSingleAddition({...gate,releaseEnabled:true,storage:{list:async()=>[r],put:async()=>{}},readMembers:async()=>before,sendOne:async()=>sent++}),/Unresolved/);assert.equal(sent,1);});

import {hasAudibleSignal} from '../src/core.mjs';
import {favoritesCompletion,favoritesPassSummary,usableFavoritesScan,completePhotoEvidence} from '../src/core.mjs';
import {recoverySummary,recoveryCandidates,discoveryRows} from '../src/core.mjs';
test('multi-source recovery keeps observed favorites and collection-only candidates distinct',()=>{const missing='3234567890123456789',other='4234567890123456789',run={count:1,status:'partial',expectedCount:3,completionBasis:'stable-visible-end-without-matching-count',observedIds:[id]};const snapshot={collectionId:col,ids:[id,missing,missing],identityVerified:true,complete:false};const found=discoveryRows(snapshot);assert.equal(found.length,2);assert.ok(found.every(v=>!v.favorite&&!v.confirmed&&!v.authentic));assert.deepEqual(discoveryRows({...snapshot,identityVerified:false}),[]);const rows=[{id,favorite:true},{...found[1],availability:'available'},{id:other,favorite:true,excluded:true}];const summary=recoverySummary(rows,run,[{snapshot}]);assert.equal(summary.latestObserved,1);assert.equal(summary.unknownCount,2);assert.equal(summary.collectionOnly,1);assert.equal(summary.available,1);assert.deepEqual(recoveryCandidates(rows,run,[{snapshot}]).map(v=>v.id),[missing]);assert.deepEqual(recoveryCandidates(rows.map(v=>({...v,availabilityCheckedAt:new Date().toISOString()})),run,[{snapshot}]),[]);});
test('a count mismatch permits local analysis without claiming completeness; exact ID comparisons are diagnostic',()=>{const id3='3234567890123456789',run={count:2,expectedCount:3,status:'partial',completionBasis:'stable-visible-end-without-matching-count',observedIds:[id,id2]};assert.equal(usableFavoritesScan(run),true);assert.equal(usableFavoritesScan({...run,historicalOnly:true}),false);assert.equal(usableFavoritesScan({...run,status:'running'}),false);const summary=favoritesPassSummary(run,{observedIds:[id,id3]});assert.equal(summary.notAccountedFor,1);assert.equal(summary.newSincePrevious,1);assert.equal(summary.previousNotSeen,1);assert.equal(summary.unionAcrossTwoPasses,3);assert.equal(summary.sameVisibleIds,false);assert.equal(favoritesCompletion(run),'partial');assert.equal(favoritesPassSummary(run,run).sameVisibleIds,true);});
test('only a stable matching Favorites count completes a scan',()=>{assert.equal(favoritesCompletion({count:2641,expectedCount:2641,countChanged:false}),'completed');assert.equal(favoritesCompletion({count:417,expectedCount:2641,countChanged:false}),'partial');assert.equal(favoritesCompletion({count:2641,expectedCount:2641,countChanged:true}),'partial');assert.equal(favoritesCompletion({count:1,expectedCount:null,countChanged:false}),'unverified');});
test('partial carousel evidence and text-first triage cannot unlock automatic placement',()=>{const p={...video,mediaType:'photo',photoCoverage:{expected:6,fetched:6,analyzed:5,complete:false}};assert.equal(completePhotoEvidence(p),false);assert.equal(placementGate({...gate,video:p}).ok,false);assert.equal(manualPlacementGate({...gate,video:p}).ok,false);assert.equal(completePhotoEvidence({...p,photoCoverage:{expected:6,fetched:6,analyzed:6,complete:true}}),true);assert.equal(placementGate({...gate,video:{...video,analysisDepth:'text-triage'}}).ok,false);});
import {test as audioGuardTest} from 'node:test';
import audioGuardAssert from 'node:assert/strict';
audioGuardTest('near silence cannot become transcript evidence',()=>{
  audioGuardAssert.equal(hasAudibleSignal(new Float32Array(16000)),false);
  audioGuardAssert.equal(hasAudibleSignal(new Float32Array(16000).fill(0.0001)),false);
  audioGuardAssert.equal(hasAudibleSignal(Float32Array.from({length:16000},(_,i)=>Math.sin(i/9)*0.05)),true);
});
