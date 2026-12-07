export const SCHEMA = 1;
export const MIN_CONFIDENCE = 0.90;
export const TARGET_PRECISION = 0.95;
export const ID = /^\d{8,22}$/;
export const validId = x => typeof x === 'string' && ID.test(x);
export const ownerKey = x => String(x || '').trim().replace(/^@/,'').toLowerCase();
export const validOwner = x => /^[a-z0-9._]{1,40}$/.test(ownerKey(x)) && ownerKey(x) !== '_';
// An explicit challenge or HTTP access/rate restriction must stop the batch,
// including restrictions raised by an original media or subtitle request.
export function isSourceAccessBlock(error){
  return /CAPTCHA|verification timed out|HTTP (?:401|403|429)\b|unexpected HTML response|own TikTok profile|no longer on TikTok/i.test(String(error?.message||error));
}
export function isSystemicModelError(error){
  return /(?:local model|OCR) operation timed out|local model initialization failed|out of memory|permission/i.test(String(error?.message||error));
}
// Native detail responses can use these exact official playback hosts in
// addition to the documented CDN suffixes. Never accept arbitrary TikTok
// subdomains, credential-bearing URLs or non-HTTPS media.
export function mediaUrlAllowed(raw){
  try{const u=new URL(raw);return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&(['v16-webapp-prime.tiktok.com','v19-webapp-prime.tiktok.com'].includes(u.hostname)||['tiktokcdn.com','tiktokcdn-eu.com','tiktokcdn-us.com','tiktokv.com','byteoversea.com','ibytedtos.com','muscdn.com'].some(h=>u.hostname===h||u.hostname.endsWith('.'+h)));}catch{return false;}
}
export function incompleteAnalysis(v,currentAnalysisKey=null){
  return !!(v?.favorite&&!v.excluded&&!v.historicalOnly&&v.authentic&&(v.prediction||v.sourceHash||v.analysisDepth)&&v.status!=='queued'&&v.status!=='analyzing'&&(!completeSourceAnalysis(v)||(typeof currentAnalysisKey==='string'&&currentAnalysisKey.length>0&&v.analysisKey!==currentAnalysisKey)));
}
export function pendingAnalysis(v){return ['queued','analyzing','error','needs_content'].includes(v?.status);}
export function invalidatePrediction(v){
  return {...v,status:pendingAnalysis(v)?v.status:v.confirmed?'confirmed':v.status==='suggested'?'review':v.status,prediction:v.prediction?{...v.prediction,confidence:null,automaticEligible:false,modelSignature:null}:null};
}
// A direct authenticated exact-post response is a distinct membership source.
// It must never be represented as a DOM Favorites observation.
export function applyNativeFavoriteCheck(video,result){
  if(result?.id!==video?.id||result.availability!=='available'||typeof result.collected!=='boolean'||!Number.isFinite(Date.parse(result.checkedAt)))return video;
  const next={...video,nativeFavorite:result.collected,nativeFavoriteCheckedAt:result.checkedAt,nativeFavoriteEvidence:'authenticated-exact-post-detail'};
  if(result.collected){next.favorite=true;if(!video.authentic&&!video.confirmed)next.status='queued';}
  else if(video.favorite===true){next.favoriteConflict=true;next.prediction=video.prediction?{...video.prediction,automaticEligible:false}:video.prediction;}
  if(result.collected)next.favoriteConflict=false;
  return next;
}
export function favoritesCompletion({count,expectedCount,countChanged}){return !Number.isSafeInteger(expectedCount)||expectedCount<0?'unverified':!countChanged&&count===expectedCount?'completed':'partial';}
// Compare exact IDs across completed attempts, never treat a historical union as a live count.
export function favoritesPassSummary(current,previous=null){
  const ids=new Set((current.observedIds||[]).filter(validId)),expected=Number.isSafeInteger(current.expectedCount)&&current.expectedCount>=0?current.expectedCount:null;
  const prior=previous&&Array.isArray(previous.observedIds)?new Set(previous.observedIds.filter(validId)):null;
  return {observed:ids.size,reported:expected,notAccountedFor:expected===null?null:Math.max(0,expected-ids.size),previousObserved:prior?.size??null,newSincePrevious:prior?[...ids].filter(id=>!prior.has(id)).length:null,previousNotSeen:prior?[...prior].filter(id=>!ids.has(id)).length:null,unionAcrossTwoPasses:prior?new Set([...prior,...ids]).size:null,sameVisibleIds:prior?ids.size===prior.size&&[...ids].every(id=>prior.has(id)):null};
}
export function usableFavoritesScan(run){return !!(run&&!run.historicalOnly&&['completed','partial','unverified'].includes(run.status)&&['stable-visible-end-and-matching-favorites-count','stable-visible-end-without-matching-count'].includes(run.completionBasis)&&run.count>0);}
// Historic direct observations are not proof that an item is still a favorite.
export function directlyObservedIds(rows,run=null){
  const ids=new Set(rows.filter(v=>!v.historicalOnly&&validId(v.id)&&typeof v.lastFavoriteSeenAt==='string'&&Number.isFinite(Date.parse(v.lastFavoriteSeenAt))).map(v=>v.id));
  if(run&&!run.historicalOnly){for(const id of [...(run.observedIds||[]),...(run.previousPass?.observedIds||[])])if(validId(id))ids.add(id);}
  return ids;
}
export function cumulativeFavorites(rows,run=null){
  const direct=directlyObservedIds(rows,run),latest=new Set(run&&!run.historicalOnly?(run.observedIds||[]).filter(validId):[]),reported=run&&!run.historicalOnly&&Number.isSafeInteger(run.expectedCount)&&run.expectedCount>=0?run.expectedCount:null;
  const bestPass=run&&!run.historicalOnly?Math.max(Number.isSafeInteger(run.bestPass)?run.bestPass:0,run.previousPass?.observedIds?.filter(validId).length||0,usableFavoritesScan(run)?latest.size:0):0;
  const baseline=run&&!run.historicalOnly&&Number.isSafeInteger(run.cumulativeAtStart)?run.cumulativeAtStart:null,atEnd=usableFavoritesScan(run)&&Number.isSafeInteger(run.cumulativeAtEnd)?run.cumulativeAtEnd:direct.size;
  return {latestObserved:latest.size,everObserved:direct.size,bestPass,reported,notSeenThisPass:[...direct].filter(id=>!latest.has(id)).length,newAcrossAllPasses:baseline!==null&&atEnd>=baseline?atEnd-baseline:null,arithmeticDifference:reported===null?null:reported-direct.size,latestCountMatched:usableFavoritesScan(run)&&favoritesCompletion(run)==='completed'};
}
export function recoverySummary(rows,run,memberships=[]){
  const observed=new Set(usableFavoritesScan(run)?(run.observedIds||[]).filter(validId):[]),members=new Set(memberships.filter(m=>m.snapshot?.complete===true||m.snapshot?.identityVerified===true).flatMap(m=>m.snapshot.ids||[]).filter(validId));
  const known=rows.filter(v=>!v.excluded&&validId(v.id)&&!observed.has(v.id)&&(v.favorite===true||v.lastFavoriteSeenAt||v.favoriteObservation==='not-seen-in-count-matched-scan'||members.has(v.id)||v.source==='collection-discovery'||v.source==='legacy-import'));
  const direct=directlyObservedIds(rows,run),nativeOnly=known.filter(v=>!direct.has(v.id)&&v.nativeFavorite===true&&v.nativeFavoriteEvidence==='authenticated-exact-post-detail'&&Number.isFinite(Date.parse(v.nativeFavoriteCheckedAt)));return {...cumulativeFavorites(rows,run),latestObserved:observed.size,reported:usableFavoritesScan(run)?run.expectedCount??null:null,unknownCount:usableFavoritesScan(run)&&Number.isSafeInteger(run.expectedCount)?Math.max(0,run.expectedCount-observed.size):null,collectionIds:members.size,collectionOnly:[...members].filter(id=>!observed.has(id)).length,collectionNeverSeen:[...members].filter(id=>!direct.has(id)).length,knownMissing:known.length,knownPreviouslySeen:known.filter(v=>direct.has(v.id)).length,nativeFavoriteOutsideDirect:nativeOnly.length,nativeNotFavorite:known.filter(v=>v.nativeFavorite===false).length,available:known.filter(v=>v.availability==='available').length,unavailable:known.filter(v=>v.availability==='unavailable').length,unverified:known.filter(v=>!['available','unavailable'].includes(v.availability)).length};
}
export function recoveryCandidates(rows,run,memberships=[],now=Date.now()){
  const seen=new Set(usableFavoritesScan(run)?run.observedIds||[]:[]),members=new Set(memberships.filter(m=>m.snapshot?.complete===true||m.snapshot?.identityVerified===true).flatMap(m=>m.snapshot.ids||[]));
  const direct=directlyObservedIds(rows,run),priority=v=>!direct.has(v.id)&&(members.has(v.id)||v.collectionDiscoveryIds?.length)?0:!direct.has(v.id)?1:2;
  return rows.filter(v=>validId(v.id)&&!v.excluded&&!seen.has(v.id)&&(v.favorite||v.lastFavoriteSeenAt||v.favoriteObservation==='not-seen-in-count-matched-scan'||members.has(v.id)||v.source==='collection-discovery'||v.source==='legacy-import')&&(!v.availabilityCheckedAt||!Number.isFinite(Date.parse(v.availabilityCheckedAt))||now-Date.parse(v.availabilityCheckedAt)>=86400000)).sort((a,b)=>priority(a)-priority(b)||String(a.availabilityCheckedAt||'').localeCompare(String(b.availabilityCheckedAt||''))||a.id.localeCompare(b.id));
}
export function discoveryRows(snapshot){
  if(!(snapshot?.complete===true||snapshot?.identityVerified===true)||!validId(snapshot.collectionId))return [];
  return [...new Set((snapshot.ids||[]).filter(validId))].map(id=>({id,url:'https://www.tiktok.com/@_/video/'+id,mediaType:'unknown',favorite:false,authentic:false,confirmed:false,status:'needs_content',source:'collection-discovery',collectionDiscoveryIds:[snapshot.collectionId],collectionDiscoveredAt:snapshot.checkedAt}));
}
export const norm = x => String(x || '').normalize('NFKC').toLowerCase().replace(/https?:\/\/\S+|@[a-z0-9._]+/gi,' ').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export const clean = (x,n=12000) => typeof x === 'string' ? x.trim().slice(0,n) : '';
export function videoLink(raw) {
  try {
    const u = new URL(raw);
    if(u.protocol!=='https:'||u.port||u.username||u.password) return null;
    const direct = ['www.tiktok.com','tiktok.com','m.tiktok.com'].includes(u.hostname) && u.pathname.match(/^\/@([A-Za-z0-9._]+)\/(video|photo)\/(\d{8,22})\/?$/);
    const shared = ['www.tiktokv.com','tiktokv.com'].includes(u.hostname) && u.pathname.match(/^\/share\/video\/(\d{8,22})\/?$/);
    if(direct) return {id:direct[3],url:'https://www.tiktok.com/@'+direct[1]+'/'+direct[2]+'/'+direct[3],mediaType:direct[2]};
    if(shared) return {id:shared[1],url:'https://www.tiktokv.com/share/video/'+shared[1]+'/',mediaType:'unknown'};
  }catch{}
  return null;
}
export function collectionLink(raw) {
  try {
    const u=new URL(raw);
    if(u.origin!=='https://www.tiktok.com'||u.username||u.password) return null;
    const m=u.pathname.match(/^\/@([A-Za-z0-9._]+)\/collection\/(.+)-(\d{8,22})\/?$/);
    return m && validOwner(m[1]) ? {owner:ownerKey(m[1]),id:m[3],slug:decodeURIComponent(m[2]),url:u.origin+u.pathname.replace(/\/$/,'')} : null;
  }catch{return null;}
}
export function parseLegacy(data){
  const rows=Array.isArray(data)?data:Array.isArray(data?.videos)?data.videos:
    data?.videos&&typeof data.videos==='object'?Object.entries(data.videos).map(([id,row])=>({...row,id:row?.id||id})):null;
  if(!rows)throw Error('Legacy import requires an array or a videos array.');
  const result=new Map();
  for(const row of rows){
    if(!row||typeof row!=='object')continue;
    const link=videoLink(row.url||row.link);
    if(!link||String(row.id)!==link.id)continue;
    const historical=historicalClone(row,200000);
    result.set(link.id,{...link,favorite:false,source:'legacy-import',legacyFavoriteCandidate:true,description:clean(row.description),transcript:clean(row.transcript),transcriptSource:clean(row.transcriptSource,100),creator:clean(row.author||row.creator,80),legacySuggestion:clean(row.collection||row.category,200),legacyStatus:clean(row.status,100),legacyConfidence:Number.isFinite(row.confidence)?Math.max(0,Math.min(1,row.confidence)):null,legacyReason:clean(row.reason,3000),legacyError:clean(row.error||row.previousError||row.metadataError,1000),legacyMetadataStatus:clean(row.metadataStatus,80),legacyMetadataAttempts:Number.isSafeInteger(row.metadataAttempts)?row.metadataAttempts:0,legacyMetadataCheckedAt:clean(row.metadataCheckedAt,100),legacyClassifiedAt:clean(row.classifiedAt,100),legacyClassificationSource:clean(row.classificationSource,120),legacySourceHash:clean(row.sourceHash,100),legacyRecord:historical,authentic:false,confirmed:false,status:'review'});
  }
  return [...result.values()];
}
function historicalClone(value,maxChars=200000){
  try{
    const seen=new WeakSet(),cleaned=(v,depth=0)=>{
      if(v===null||typeof v==='boolean'||typeof v==='number')return v;
      if(typeof v==='string')return v.slice(0,50000);
      if(typeof v!=='object'||depth>10)return undefined;
      if(seen.has(v))return undefined;seen.add(v);
      if(Array.isArray(v))return v.slice(0,250).map(x=>cleaned(x,depth+1)).filter(x=>x!==undefined);
      const out={};
      for(const [k,x] of Object.entries(v)){
        if(/token|cookie|password|authorization|secret|sessionkey|csrf/i.test(k))continue;
        const next=cleaned(x,depth+1);if(next!==undefined)out[k]=next;
      }
      return out;
    };
    const out=cleaned(value),json=JSON.stringify(out);
    if(json.length>maxChars)throw Error('Historical record exceeds safe import size');
    return out;
  }catch(e){if(e.message==='Historical record exceeds safe import size')return {truncated:true,reason:e.message};return null;}
}
export function parseScopeExclusions(data){
  if(!data||!Array.isArray(data.records)||data.records.length>100||!Number.isSafeInteger(data.originalCount)||!Number.isSafeInteger(data.activeCount)||!Number.isSafeInteger(data.excludedCount)||data.originalCount!==data.activeCount+data.excludedCount||data.records.length!==data.excludedCount)throw Error('Invalid scope-exclusion file or inconsistent counts.');
  const records=[],seen=new Set();
  for(const row of data.records){
    const link=videoLink(row?.url);
    if(!validId(row?.id)||link?.id!==row.id||seen.has(row.id)||typeof row.disposition!=='string')throw Error('Invalid or duplicate scope exclusion.');
    seen.add(row.id);records.push({id:row.id,url:link.url,disposition:clean(row.disposition,120),reason:clean(row.reason||row.disposition,500),record:historicalClone(row,50000),historicalOnly:true,authorization:false});
  }
  return {originalCount:data.originalCount,activeCount:data.activeCount,excludedCount:data.excludedCount,records,authorization:false,historicalOnly:true};
}
export function parsePhotoDecisionPlan(data){
  if(!data||data.schemaVersion!==1||typeof data.scope!=='string'||!data.scope.toLowerCase().includes('photo')||!Array.isArray(data.rows)||data.rows.length>100||data.expectedTotal!==data.rows.length)throw Error('Invalid photo-decision plan.');
  const rows=[],seen=new Set();
  for(const row of data.rows){
    const link=videoLink(row?.url);
    if(!validId(row?.id)||link?.id!==row.id||seen.has(row.id)||!Number.isSafeInteger(row.imageCount)||row.imageCount<1)throw Error('Invalid or duplicate photo decision.');
    seen.add(row.id);rows.push({id:row.id,url:link.url,collection:clean(row.collection,200),confidence:Number.isFinite(row.confidence)?row.confidence:null,reason:clean(row.reason,3000),reviewerApproved:row.reviewerApproved===true,fullCarouselReviewed:row.fullCarouselReviewed===true,coverOnly:row.coverOnly===true,imageCount:row.imageCount,record:historicalClone(row,100000),historicalOnly:true,authorization:false,nativeWritePerformed:false});
  }
  return {scope:data.scope,expectedSeedCount:data.expectedSeedCount,expectedTotal:data.expectedTotal,rows,historicalOnly:true,authorization:false,nativeWritePerformed:false};
}
export function parseLegacyJournal(data){
  if(!data||typeof data!=='object'||!data.operations||typeof data.operations!=='object'||Array.isArray(data.operations))throw Error('Expected the previous Organizer writeback-verified.json archive.');
  const operations=[];
  for(const [key,row] of Object.entries(data.operations)){
    if(!row||typeof row!=='object')continue;
    const ids=[...new Set((Array.isArray(row.ids)?row.ids:row.videoId?[row.videoId]:[]).filter(validId))];
    if(!ids.length)continue;
    operations.push({id:clean(row.id||key,100),videoIds:ids,collection:clean(row.collection,200),status:clean(row.status,80)||'unknown',reservedAt:clean(row.reservedAt,100),verifiedAt:clean(row.verifiedAt,100),beforeCount:Number.isSafeInteger(row.beforeCount)?row.beforeCount:null,afterCount:Number.isSafeInteger(row.afterCount)?row.afterCount:null,record:historicalClone(row,100000),historicalOnly:true,authorization:false,nativeWritePerformed:false});
  }
  const videos=data.videos&&typeof data.videos==='object'?Object.entries(data.videos).map(([id,row])=>({id,record:historicalClone(row,100000),historicalOnly:true,authorization:false})):[],exceptions=data.exceptions&&typeof data.exceptions==='object'?Object.entries(data.exceptions).map(([id,row])=>({id,record:historicalClone(row,100000),historicalOnly:true,authorization:false})):[];
  const audits={currentNativeMembershipAudit:historicalClone(data.currentNativeMembershipAudit,500000),currentNativeMembershipAuditHistory:historicalClone(data.currentNativeMembershipAuditHistory,2000000),currentLegacyMembershipAudit:historicalClone(data.currentLegacyMembershipAudit,500000),profileInventoryAuditHistory:historicalClone(data.profileInventoryAuditHistory,1000000),currentProfileInventoryAudit:historicalClone(data.currentProfileInventoryAudit,500000)};
  return {version:data.version,operations,videos,exceptions,audits,summary:{operations:operations.length,verified:operations.filter(x=>x.status==='verified').length,uncertain:operations.filter(x=>x.status==='uncertain').length,reconciled:operations.filter(x=>x.status==='reconciled').length,videoRecords:videos.length,exceptions:exceptions.length},historicalOnly:true,authorization:false,nativeWritePerformed:false};
}
export function inventoryStatus(snapshot,account,now=Date.now(),ttl=15*60*1000){
  if(!snapshot||snapshot.historicalOnly||ownerKey(snapshot.account)!==ownerKey(account))return {ok:false,reason:'Wrong, missing or historical account inventory'};
  const {cards,api,reported,apiTotal,complete,checkedAt}=snapshot;
  if(!Array.isArray(cards)||!Array.isArray(api)||!Number.isSafeInteger(reported)||reported<0||!Number.isSafeInteger(apiTotal)||apiTotal!==reported||cards.length!==reported||api.length!==reported||complete!==true)
    return {ok:false,reason:'Incomplete collection inventory'};
  const valid=rows=>rows.every(c=>validId(c.id)&&typeof c.name==='string'&&c.name.trim()&&Number.isSafeInteger(c.count)&&c.count>=0)&&new Set(rows.map(c=>c.id)).size===rows.length;
  if(!valid(cards)||!valid(api)||!cards.every(c=>api.some(a=>a.id===c.id&&a.name===c.name&&a.count===c.count)))return {ok:false,reason:'Collection identities or counts disagree'};
  const time=Date.parse(checkedAt); if(!Number.isFinite(time)||time>now+1000||now-time>ttl)return {ok:false,reason:'Inventory expired'};
  if(snapshot.ownProfile!==true)return {ok:false,reason:'Own account not independently established'};
  return {ok:true,reason:'Collection inventory verified'};
}
// Individual identity checks do not certify the full collection universe.
export function collectionIdentityStatus(snapshot,account,collection,now=Date.now(),ttl=15*60*1000){
  if(!snapshot||!validOwner(ownerKey(account))||snapshot.account!==ownerKey(account)||snapshot.ownProfile!==true||snapshot.historicalOnly||!validId(collection?.id)||typeof collection.name!=='string'||!collection.name.trim()||!Array.isArray(snapshot.cards)||!Array.isArray(snapshot.api))return {ok:false,reason:'Own collection identity not established'};
  const time=Date.parse(snapshot.checkedAt);if(!Number.isFinite(time)||time>now+1000||now-time>ttl)return {ok:false,reason:'Inventory expired'};
  const cards=snapshot.cards.filter(c=>c?.id===collection.id),api=snapshot.api.filter(c=>c?.id===collection.id),c=cards[0],a=api[0];
  if(cards.length!==1||api.length!==1||c.name!==collection.name||a.name!==c.name||!Number.isSafeInteger(c.count)||c.count<0||a.count!==c.count)return {ok:false,reason:'Exact collection identity or counts disagree'};
  return {ok:true,count:c.count,reason:'Exact collection identity verified; full inventory may be incomplete'};
}
// Retained count matches are diagnostic only: they never authorize a new mutation.
export function membershipSnapshotMatches(s,account,c){return !!(s&&c&&validId(c.id)&&s.account===account&&s.collectionId===c.id&&s.complete===true&&!s.historicalOnly&&Array.isArray(s.ids)&&s.ids.every(validId)&&new Set(s.ids).size===s.ids.length&&Number.isSafeInteger(c.count)&&c.count===s.ids.length&&(s.collectionName==null||s.collectionName===c.name)&&(s.detailCount==null||s.detailCount===c.count));}
export function membershipRetryTargets(collections,memberships,account){const byId=new Map(memberships.map(m=>[m.id,m.snapshot]));return collections.filter(c=>!membershipSnapshotMatches(byId.get(c.id),account,c));}
export function exactAddition(before,after,id){
  if(!validId(id)||!Array.isArray(before?.ids)||!Array.isArray(after?.ids)||before.complete!==true||after.complete!==true||
    before.collectionId!==after.collectionId||before.account!==after.account||before.ids.some(x=>!validId(x))||after.ids.some(x=>!validId(x)))return false;
  const a=new Set(before.ids), b=new Set(after.ids);
  return a.size===before.ids.length&&b.size===after.ids.length&&!a.has(id)&&b.size===a.size+1&&b.has(id)&&[...a].every(x=>b.has(x));
}
// Prior operations are evidence, not permission. Unknown or unresolved historical
// outcomes quarantine the same video even when a different target is proposed.
export function historicalOperationBlock(legacyJournal,videoId,collection){
  if(!Array.isArray(legacyJournal))return true;
  return legacyJournal.some(j=>j.videoIds?.includes(videoId)&&(j.collection===collection?.name||j.collectionId===collection?.id||j.readback?.collectionId===collection?.id||!['verified','reconciled_present'].includes(j.status)));
}
export function placementGate({snapshot,account,video,collection,prediction,model,journal=[],legacyJournal=[],authorization,now=Date.now()}){
  const inv=inventoryStatus(snapshot,account,now); if(!inv.ok)return inv;
  if(authorization!==true)return {ok:false,reason:'No explicit authorization'};
  if(!video||video.favorite!==true||video.excluded||video.favoriteConflict||video.nativeFavorite===false||video.authentic!==true||!validId(video.id)||!video.sourceHash)return {ok:false,reason:'Favorite identity or evidence missing'};
  if(!completeSourceAnalysis(video))return {ok:false,reason:'Complete source analysis is required'};
  if(!collection||!snapshot.api.some(c=>c.id===collection.id&&c.name===collection.name))return {ok:false,reason:'Collection not verified'};
  if(journal.some(j=>['reserved','uncertain'].includes(j.status)))return {ok:false,reason:'Unresolved operation'};
  if(journal.some(j=>j.videoId===video.id&&j.collectionId===collection.id&&['verified','verified_history','uncertain','reserved','already_present'].includes(j.status)))return {ok:false,reason:'Operation already exists'};
  if(historicalOperationBlock(legacyJournal,video.id,collection))return {ok:false,reason:'Historical operation requires reconciliation; do not repeat or move an uncertain video'};
  if(prediction?.automaticEligible!==true||prediction.collectionId!==collection.id||prediction.sourceHash!==video.sourceHash||prediction.modelSignature!==model?.signature||model?.validationVersion!==3||model.analysisKey!==video.analysisKey||!Number.isFinite(prediction.confidence)||prediction.confidence<MIN_CONFIDENCE||prediction.confidence>1||model?.passed!==true||!model.classes?.includes(collection.id))
    return {ok:false,reason:'Model not independently validated for this prediction'};
  return {ok:true,reason:'All classification gates passed'};
}
export function cosine(a,b){
  if(!a||!b||a.length!==b.length||!a.length)return 0;
  let dot=0,aa=0,bb=0;
  for(let i=0;i<a.length;i++){if(!Number.isFinite(a[i])||!Number.isFinite(b[i]))return 0;dot+=a[i]*b[i];aa+=a[i]*a[i];bb+=b[i]*b[i];}
  return aa&&bb?Math.max(-1,Math.min(1,dot/Math.sqrt(aa*bb))):0;
}
const tokenSet=x=>new Set(norm(x).split(' ').filter(x=>x.length>2));
function overlap(a,b){const x=tokenSet(a),y=tokenSet(b);if(!x.size||!y.size)return 0;return [...x].filter(k=>y.has(k)).length/Math.sqrt(x.size*y.size);}
const unit=x=>Math.max(0,Math.min(1,x));
// Store a bounded but substantially larger OCR result. The combined budget
// includes two separators plus the description and transcript limits.
export const OCR_TEXT_LIMIT=48000;
export const EVIDENCE_TEXT_LIMIT=72002;
export const MODEL_TEXT_LIMIT=EVIDENCE_TEXT_LIMIT+9;
export function fullEvidenceText(v){return [v.description,v.transcript,v.ocr].filter(x=>typeof x==='string'&&x.trim()).join('\n');}
export function evidenceText(v){return fullEvidenceText(v).slice(0,EVIDENCE_TEXT_LIMIT);}
export function boundedOcrEvidence(texts){const full=[...new Set(texts)].join('\n').trim();return {text:full.slice(0,OCR_TEXT_LIMIT),sourceChars:full.length,complete:full.length<=OCR_TEXT_LIMIT};}
export function modelTextInput(text,prefix='query'){
  if(typeof text!=='string'||!['query','passage'].includes(prefix)||text.trim().length>EVIDENCE_TEXT_LIMIT)throw Error('Local model text exceeds evidence limit');
  return prefix+': '+text.trim();
}
export function completePhotoEvidence(v){const c=v?.photoCoverage;return v?.mediaType!=='photo'||(Number.isSafeInteger(c?.expected)&&c.expected>0&&c.fetched===c.expected&&c.analyzed===c.expected&&c.complete===true);}
// Full means all required modalities were actually acquired and analyzed.
// Old photo analyses have exact slide coverage; old videos without explicit
// frame/audio coverage remain available as evidence but cannot unlock writes.
export function completeSourceAnalysis(v){
  if(v?.authentic!==true||v.historicalOnly||v.analysisDepth!=='full'||!v.sourceHash||(v.analysisIssues||[]).length)return false;
  // An old OCR result exactly at the former silent cap is ambiguous, not
  // proven truncated. Keep the record but require renewed source analysis.
  if(v.textCoverage){const t=v.textCoverage;if(t.complete!==true||t.ocrSourceChars!==(v.ocr||'').length||t.combinedChars!==fullEvidenceText(v).length||t.combinedChars>EVIDENCE_TEXT_LIMIT)return false;}
  else if((v.ocr||'').length>=12000||fullEvidenceText(v).length>=24000)return false;
  if(v.mediaType==='photo')return completePhotoEvidence(v);
  const c=v.videoCoverage;
  return v.mediaType==='video'&&c?.complete===true&&c.mediaDownloaded===true&&[4,10].includes(c.expectedFrames)&&c.capturedFrames===c.expectedFrames&&c.analyzedFrames===c.expectedFrames&&['native-captions','local-speech'].includes(c.audioEvidence);
}
export function reviewedTrainingExample(v){const r=v?.sourceReview;return !!(v?.confirmed===true&&v.favorite===true&&!v.excluded&&!v.favoriteConflict&&v.nativeFavorite!==false&&completeSourceAnalysis(v)&&validId(v.label)&&r?.sourceHash===v.sourceHash&&r.collectionId===v.label&&r.fullOriginalReviewed===true&&Number.isFinite(Date.parse(r.reviewedAt)));}
export function mergeAnalyzedSource(original,data){
  const next={...original,...data};
  for(const key of ['transcriptSource','photoCoverage','videoCoverage','textCoverage','thumbnail','embedding','embeddingKey','manualFrameUsed'])if(!Object.hasOwn(data,key))delete next[key];
  if(original.sourceHash!==data.sourceHash&&(original.confirmed||original.sourceReview)){
    next.confirmed=false;next.sourceReview=null;next.confirmedAt=null;
    next.reviewInvalidatedReason='Original source hash changed; prior decision retained in analysis history.';
  }
  return next;
}
export function rank(video,profiles,training=[],weights={text:.60,neighbors:.30,lexical:.10,visual:.25}){
  if(!profiles.length)return [];
  const text=evidenceText(video);
  if(!text.trim()&&!(video.visual&&Object.keys(video.visual).length))return [];
  const vec=video.embedding;
  const byLabel=new Map();for(const e of training){if(e.id===video.id||e.embedding?.length!==vec?.length)continue;const rows=byLabel.get(e.label)||[];rows.push(e);byLabel.set(e.label,rows);}
  return profiles.map(p=>{
    const candidates=byLabel.get(p.id)||[];
    const similarities=vec?candidates.map(e=>unit((cosine(vec,e.embedding)+1)/2)).sort((a,b)=>b-a).slice(0,5):[];
    const components=[];
    if(vec&&p.embedding?.length===vec.length)components.push([unit((cosine(vec,p.embedding)+1)/2),weights.text,'semantic profile']);
    if(similarities.length)components.push([similarities.reduce((a,b)=>a+b,0)/similarities.length,weights.neighbors,'confirmed examples']);
    if(text)components.push([overlap(text,p.name+' '+(p.description||'')),weights.lexical,'shared terms']);
    if(Number.isFinite(video.visual?.[p.id]))components.push([unit(video.visual[p.id]),weights.visual,'visual similarity']);
    const denom=components.reduce((s,x)=>s+x[1],0);
    return {collectionId:p.id,name:p.name,score:denom?components.reduce((s,x)=>s+x[0]*x[1],0)/denom:0,examples:candidates.length,signals:components.map(([score,weight,name])=>({name,score,weight}))};
  }).sort((a,b)=>b.score-a.score||a.collectionId.localeCompare(b.collectionId));
}
export function qualityOf(ranking){
  if(ranking.length<2)return null;
  // A bounded ranking statistic, not a probability.
  return unit(.35*ranking[0].score+.65*Math.max(0,ranking[0].score-ranking[1].score));
}
export function wilsonLower(correct,total,z=1.96){
  if(!total)return 0;
  const p=correct/total, zz=z*z;
  return (p+zz/(2*total)-z*Math.sqrt((p*(1-p)+zz/(4*total))/total))/(1+zz/total);
}
function hash32(str){let n=2166136261;for(const c of String(str)){n^=c.charCodeAt(0);n=Math.imul(n,16777619);}return n>>>0;}
export function groupedRows(rows){
  const parent=rows.map((_,i)=>i);
  const root=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
  const union=(i,j)=>{const a=root(i),b=root(j);if(a!==b)parent[b]=a;};
  const groups=new Map();
  rows.forEach((v,i)=>{
    const text=norm(evidenceText(v));
    const keys=[text.length>=12?'text:'+text:'',v.creator?'creator:'+ownerKey(v.creator):'',v.sourceHash?'hash:'+v.sourceHash:''].filter(Boolean);
    for(const k of keys){if(groups.has(k))union(i,groups.get(k));else groups.set(k,i);}
  });
  // Group highly similar normalized captions sharing a substantial prefix.
  const prefixes=new Map();
  rows.forEach((v,i)=>{const t=norm(evidenceText(v));if(t.length<60)return;const k=t.slice(0,60);if(prefixes.has(k))union(i,prefixes.get(k));else prefixes.set(k,i);});
  const members=new Map();rows.forEach((v,i)=>{const k=root(i);if(!members.has(k))members.set(k,[]);members.get(k).push(v);});
  return [...members.values()];
}
export function groupedSplit(rows){
  const result={train:[],tune:[],calibration:[],test:[]};
  for(const group of groupedRows(rows)){
    const n=hash32(group.map(v=>v.id).sort()[0])%100;
    result[n<50?'train':n<65?'tune':n<80?'calibration':'test'].push(...group);
  }
  return result;
}
const weightOptions=[
  {text:.60,neighbors:.30,lexical:.10,visual:.25},
  {text:.45,neighbors:.50,lexical:.05,visual:.15},
  {text:.80,neighbors:.15,lexical:.05,visual:.10},
  {text:.50,neighbors:.20,lexical:.05,visual:.50}
];
const binOf=q=>q==null?-1:Math.min(9,Math.floor(q*10));
function resultFor(v,profiles,training,weights){
  const r=rank(v,profiles,training,weights), q=qualityOf(r);
  return {id:v.id,truth:v.label,chosen:r[0]?.collectionId||null,quality:q,bin:binOf(q),examples:r[0]?.examples||0};
}
export function validateModel(rows,profiles,signature,analysisKey,blindReviews=[]){
  const usable=v=>v.favorite===true&&!v.excluded&&!v.favoriteConflict&&v.nativeFavorite!==false&&completeSourceAnalysis(v)&&v.analysisKey===analysisKey&&v.embedding?.length;
  const eligible=v=>usable(v)&&reviewedTrainingExample(v)&&profiles.some(p=>p.id===v.label);
  const blind=new Map(blindReviews.map(r=>[r.videoId,r]));
  const split={train:[],tune:[],calibration:[],test:[]};
  // Group all rows, including unlabelled bridge posts. A group touched by a
  // blind review is never allowed in fitting or tuning. At most one observation
  // from that group contributes to calibration/test statistical counts.
  for(const group of groupedRows(rows)){
    const key=group.map(v=>v.id).sort()[0],held=group.filter(v=>blind.has(v.id));
    if(held.length){const v=held.filter(v=>{const r=blind.get(v.id);return usable(v)&&r.reviewProtocol==='blind-source-v2'&&r.analysisKey===analysisKey&&r.sourceHash===v.sourceHash&&['label','ambiguous','unavailable'].includes(r.kind);}).sort((a,b)=>a.id.localeCompare(b.id))[0];if(v){const r=blind.get(v.id);split[hash32('held|'+key)%100<50?'calibration':'test'].push({...v,label:r.kind==='label'&&profiles.some(p=>p.id===r.collectionId)?r.collectionId:null});}continue;}
    split[hash32('fit|'+key)%100<75?'train':'tune'].push(...group.filter(eligible));
  }
  const train=split.train;
  let weights=weightOptions[0],best=-1;
  for(const w of weightOptions){
    const hits=split.tune.reduce((s,v)=>s+Number(resultFor(v,profiles,train,w).chosen===v.label),0);
    if(hits>best){best=hits;weights=w;}
  }
  const bins={};
  for(const v of split.calibration){
    const p=resultFor(v,profiles,train,weights);
    if(p.bin<0)continue;
    const b=bins[p.bin]||{total:0,correct:0};b.total++;b.correct+=Number(p.chosen===p.truth);bins[p.bin]=b;
  }
  for(const b of Object.values(bins))b.confidence=b.total>=20?wilsonLower(b.correct,b.total):null;
  const test={total:0,correct:0,all:split.test.length,classes:{}};
  for(const v of split.test){
    const p=resultFor(v,profiles,train,weights);
    if((bins[p.bin]?.confidence??0)<MIN_CONFIDENCE||p.examples<3||!p.chosen)continue;
    const c=test.classes[p.chosen]||{total:0,correct:0};c.total++;c.correct+=Number(p.chosen===p.truth);test.classes[p.chosen]=c;
    test.total++;test.correct+=Number(p.chosen===p.truth);
  }
  const classes=Object.entries(test.classes).filter(([,v])=>v.total>=30&&v.correct/v.total>=TARGET_PRECISION&&wilsonLower(v.correct,v.total)>=MIN_CONFIDENCE).map(([k])=>k);
  // Unrepresented classes remain review-only. Require enough independent accepted cases.
  const passed=test.total>=30&&test.correct/test.total>=TARGET_PRECISION&&wilsonLower(test.correct,test.total)>=MIN_CONFIDENCE&&classes.length>0;
  return {validationVersion:3,signature,analysisKey,weights,bins,test,classes,passed,trainIds:train.map(v=>v.id),calibrationIds:split.calibration.map(v=>v.id),testIds:split.test.map(v=>v.id),counts:Object.fromEntries(Object.entries(split).map(([k,v])=>[k,v.length])),checkedAt:new Date().toISOString()};
}
export function predict(v,profiles,rows,model,signature){
  const compatible=!!model&&model.validationVersion===3&&model.signature===signature&&model.analysisKey===v.analysisKey;
  const training=compatible?rows.filter(x=>model.trainIds.includes(x.id)&&reviewedTrainingExample(x)):rows.filter(reviewedTrainingExample);
  const ranking=rank(v,profiles,training,compatible?model.weights:undefined);
  const quality=qualityOf(ranking),best=ranking[0];
  const confidence=compatible&&model.passed&&model.classes.includes(best?.collectionId)&&completeSourceAnalysis(v)&&quality!==null&&best?.examples>=3?model.bins[binOf(quality)]?.confidence??null:null;
  return {collectionId:best?.collectionId||null,ranking:ranking.slice(0,5),confidence,quality,sourceHash:v.sourceHash||null,modelSignature:compatible?signature:null,automaticEligible:!!(compatible&&model.passed&&model.classes.includes(best?.collectionId)&&confidence>=MIN_CONFIDENCE&&v.favorite&&!v.excluded&&!v.favoriteConflict&&v.nativeFavorite!==false&&completeSourceAnalysis(v))};
}
export async function sha256(value){
  const bytes=typeof value==='string'?new TextEncoder().encode(value):value;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function modelSignature(profiles,rows,blindReviews=[]){
  const p=profiles.map(x=>[x.id,x.name,x.description||'',x.embeddingKey||'']).sort((a,b)=>a[0].localeCompare(b[0]));
  const t=rows.filter(reviewedTrainingExample).map(x=>[x.id,x.label,x.sourceHash||'',x.embeddingKey||'',x.analysisKey||'',x.sourceReview.reviewedAt]).sort((a,b)=>a[0].localeCompare(b[0]));
  const b=blindReviews.map(r=>[r.videoId,r.sourceHash,r.analysisKey,r.kind,r.collectionId,r.runId,r.reviewedAt]).sort((a,b)=>a[0].localeCompare(b[0]));
  return sha256(JSON.stringify([3,p,t,b]));
}

// A conservative precheck, not speech detection. Suppress near-silence so an ASR
// model cannot fabricate a transcript for an effectively silent input.
export function hasAudibleSignal(samples){
  if(!samples||samples.length<1600)return false;
  const block=1600;
  for(let i=0;i<samples.length;i+=block){
    let power=0,n=Math.min(block,samples.length-i);
    for(let j=0;j<n;j++){const v=samples[i+j];if(!Number.isFinite(v))return false;power+=v*v;}
    if(n>=800&&Math.sqrt(power/n)>=0.003)return true;
  }
  return false;
}
