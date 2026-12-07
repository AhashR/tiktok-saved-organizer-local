import {collectionIdentityStatus,validId,exactAddition,placementGate,completeSourceAnalysis,historicalOperationBlock} from './core.mjs';
import {list,put,get} from './db.mjs';
import {analysisKeyFor} from './models.mjs';
// Release gate: the undocumented native mutation endpoint is deliberately not
// available in the public preview. The adapter below can be integration-tested
// without writing to TikTok. Manual actions happen in TikTok's own interface.
export const NATIVE_WRITE_RELEASED=false;
export function exactBeforeState(before,account,collection,count,now=Date.now()){
  const checked=Date.parse(before?.checkedAt);
  return !!(before?.complete===true&&before.identityVerified===true&&!before.historicalOnly&&before.account===account&&before.collectionId===collection.id&&before.collectionName===collection.name&&Number.isSafeInteger(count)&&count>=0&&Number.isFinite(checked)&&checked<=now+1000&&now-checked<=60000&&Array.isArray(before.ids)&&before.ids.every(validId)&&new Set(before.ids).size===before.ids.length&&before.ids.length===count&&before.detailCount===count);
}
export function exactVerifiedAddition(before,after,videoId,now=Date.now()){
  const t=Date.parse(before?.checkedAt),u=Date.parse(after?.checkedAt),collection={id:before?.collectionId,name:before?.collectionName},count=before?.ids?.length;
  return !!(validId(collection.id)&&typeof collection.name==='string'&&collection.name&&Number.isFinite(t)&&u>=t&&exactBeforeState(before,before.account,collection,count,t)&&exactBeforeState(after,before.account,collection,count+1,now)&&exactAddition(before,after,videoId));
}
export function manualPlacementGate({snapshot,account,video,collection,currentAnalysisKey,journal=[],legacyJournal=[],now=Date.now()}){
  const inv=collectionIdentityStatus(snapshot,account,collection,now);if(!inv.ok)return inv;
  if(!video||video.favorite!==true||video.excluded||video.favoriteConflict||video.nativeFavorite===false||video.authentic!==true||video.confirmed!==true||video.label!==collection?.id||!validId(video.id))return {ok:false,reason:'Confirm an authentic favorite for this exact collection first'};
  if(!video.sourceHash||video.sourceReview?.sourceHash!==video.sourceHash||video.sourceReview?.collectionId!==collection.id||video.sourceReview?.fullOriginalReviewed!==true)return {ok:false,reason:'Explicit review of the complete original post is required'};
  if(!completeSourceAnalysis(video))return {ok:false,reason:'Complete source analysis is required before placement'};
  if(typeof currentAnalysisKey!=='string'||!currentAnalysisKey||video.analysisKey!==currentAnalysisKey)return {ok:false,reason:'Fresh compatible full evidence is required before placement preparation'};
  if(!collection||!snapshot.api.some(c=>c.id===collection.id&&c.name===collection.name))return {ok:false,reason:'Collection is not verified'};
  if(journal.some(j=>['reserved','uncertain'].includes(j.status)))return {ok:false,reason:'Resolve the previous operation before preparing another'};
  if(journal.some(j=>j.videoId===video.id&&j.collectionId===collection.id&&['verified','verified_history','already_present'].includes(j.status)))return {ok:false,reason:'This operation was previously recorded; do not repeat it'};
  if(historicalOperationBlock(legacyJournal,video.id,collection))return {ok:false,reason:'The previous Organizer recorded a matching or unresolved operation. Reconcile its historical journal before preparing another operation.'};
  return {ok:true,reason:'Manual placement preparation allowed'};
}
export async function prepareManual({account,video,collection,snapshot,readMembers}){
  const [journal,legacyJournal,profiles,preferences,fresh]=await Promise.all([list(account,'journal'),list(account,'legacyJournal'),list(account,'collection'),get(account,'setting','preferences'),get(account,'video',video?.id)]);
  const currentAnalysisKey=await analysisKeyFor(profiles.filter(p=>p.active!==false),{ocr:true,vision:true,speech:true,deep:false,strategy:'adaptive',...preferences?.value});
  if(!fresh||fresh.sourceHash!==video?.sourceHash||fresh.analysisKey!==video?.analysisKey||fresh.label!==video?.label)throw Error('Source or selected collection changed; refresh the review first');
  video=fresh;
  const g=manualPlacementGate({snapshot,account,video,collection,currentAnalysisKey,journal,legacyJournal});
  if(!g.ok)throw Error(g.reason);
  const before=await readMembers(collection.id);
  const identity=collectionIdentityStatus(snapshot,account,collection);
  if(!identity.ok||!exactBeforeState(before,account,collection,identity.count))throw Error('Incomplete collection before-state or count changed since inventory; resync before placement');
  if(before.ids.includes(video.id)){
    const id=crypto.randomUUID();
    await put(account,'journal',id,{videoId:video.id,collectionId:collection.id,status:'already_present',before,createdAt:new Date().toISOString(),mode:'manual'});
    return {id,status:'already_present'};
  }
  const id=crypto.randomUUID(),record={videoId:video.id,collectionId:collection.id,status:'reserved',before,createdAt:new Date().toISOString(),mode:'manual'};
  await put(account,'journal',id,record);
  return {...record,id};
}
export async function reconcileManual({account,operationId,readMembers}){
  const record=await get(account,'journal',operationId);
  if(!record||!['reserved','uncertain'].includes(record.status))throw Error('No unresolved manual operation');
  if(!record.before?.complete)throw Error('Original before-state missing; imported history cannot be replayed.');
  let after=null,error=null;
  try{after=await readMembers(record.collectionId);}catch(e){error=String(e.message||e);}
  const verified=exactVerifiedAddition(record.before,after,record.videoId);
  const status=verified?'verified':'uncertain';
  const next={...record,after,error,status,checkedAt:new Date().toISOString()};
  await put(account,'journal',record.id,next);
  return next;
}
// Generic single-operation contract. It cannot run in the public preview.
// A future audited native adapter must re-read the account, inventory and exact
// members, issue one addition, then independently read them back.
export async function executeSingleAddition({account,video,collection,prediction,model,snapshot,authorization,readMembers,sendOne,releaseEnabled=NATIVE_WRITE_RELEASED,storage}){
  if(!releaseEnabled)throw Error('Automatic native placement is not released.');
  if(typeof storage?.listLegacy!=='function')throw Error('Historical journal reader required');
  const [journal,legacyJournal]=await Promise.all([storage.list(),storage.listLegacy()]);
  if(!Array.isArray(journal)||!Array.isArray(legacyJournal))throw Error('Operation journals could not be verified');
  const gate=placementGate({snapshot,account,video,collection,prediction,model,journal,legacyJournal,authorization});
  if(!gate.ok)throw Error(gate.reason);
  const before=await readMembers(collection.id);
  const identity=collectionIdentityStatus(snapshot,account,collection);
  if(!identity.ok||!exactBeforeState(before,account,collection,identity.count))throw Error('Incomplete native before-state or changed collection count');
  if(before.ids.includes(video.id))return {status:'already_present'};
  const id=crypto.randomUUID(),record={id,videoId:video.id,collectionId:collection.id,status:'reserved',before,createdAt:new Date().toISOString(),mode:'automatic'};
  await storage.put(record);
  let after=null,error=null;
  try{await sendOne({videoId:video.id,collectionId:collection.id,operationId:id});}catch(e){error=String(e.message||e);}
  try{after=await readMembers(collection.id);}catch(e){error=[error,String(e.message||e)].filter(Boolean).join('; ');}
  const result={...record,status:exactVerifiedAddition(before,after,video.id)?'verified':'uncertain',after,error,checkedAt:new Date().toISOString()};
  await storage.put(result);return result;
}

