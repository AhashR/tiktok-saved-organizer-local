import {validOwner,ownerKey,validId,videoLink} from './core.mjs';
import {parseArchiveAnalysisPack,sanitizeArchiveAnalysis} from './archive-analysis.mjs';
let connection;
const req=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error||Error('Transaction aborted'));});
export async function db(){
  if(!connection)connection=new Promise((resolve,reject)=>{
    const r=indexedDB.open('tiktok-local-organizer',1);
    r.onupgradeneeded=()=>{const store=r.result.createObjectStore('records',{keyPath:['account','kind','id']});store.createIndex('byKind',['account','kind']);};
    r.onsuccess=()=>{r.result.onversionchange=()=>{r.result.close();connection=null;};resolve(r.result);};r.onerror=()=>reject(r.error);r.onblocked=()=>reject(Error('Close other Organizer tabs to upgrade.'));
  });
  return connection;
}
function account(a){if(!validOwner(a))throw Error('Choose a valid TikTok account.');return ownerKey(a);}
export async function list(a,kind){const c=await db(),t=c.transaction('records','readonly');return req(t.objectStore('records').index('byKind').getAll(IDBKeyRange.only([account(a),kind])));}
export async function get(a,kind,id){const c=await db();return req(c.transaction('records','readonly').objectStore('records').get([account(a),kind,String(id)]));}
export async function put(a,kind,id,value){const c=await db(),t=c.transaction('records','readwrite');const completion=done(t);t.objectStore('records').put({...value,account:account(a),kind,id:String(id)});await completion;}
export async function putMany(a,kind,values){const c=await db(),t=c.transaction('records','readwrite');const completion=done(t),store=t.objectStore('records');for(const v of values)store.put({...v,account:account(a),kind,id:String(v.id)});await completion;}
export async function importArchiveAnalysis(a,pack){
  const key=account(a),rows=await parseArchiveAnalysisPack(pack,key);
  const c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  let added=0,existing=0,unknown=0;const additions=[];
  for(const row of rows){
    if(!await req(store.get([key,'video',row.videoId]))){unknown++;continue;}
    const old=await req(store.get([key,'archiveAnalysis',row.id]));
    if(old){
      if(JSON.stringify(sanitizeArchiveAnalysis(old,key))!==JSON.stringify(row)){t.abort();await completion.catch(()=>{});throw Error('Conflicting historical result identity');}
      existing++;continue;
    }
    additions.push(row);
  }
  for(const row of additions){store.add(row);added++;}
  await completion;return {added,existing,unknown};
}
// Archive prior source/analysis evidence in the same transaction as replacement.
export async function commitAnalyzedVideo(a,original,next){
  const key=account(a);if(!validId(original?.id)||next?.id!==original.id||!next.sourceHash)throw Error('Invalid analysis replacement');
  const c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  if(original.sourceHash&&(original.sourceHash!==next.sourceHash||original.analysisKey!==next.analysisKey)){
    const id=original.id+':'+crypto.randomUUID();
    store.put({account:key,kind:'analysisHistory',id,videoId:original.id,record:original,archivedAt:new Date().toISOString(),historicalOnly:true,authorization:false});
  }
  store.put({...next,account:key,kind:'video',id:original.id});await completion;
}
export async function mergeVideos(a,rows,{checkpoint=null}={}){
  const key=account(a),c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  let count=0;
  for(const v of rows){
    if(!validId(v.id)||videoLink(v.url)?.id!==v.id)continue;
    const old=await req(store.get([key,'video',v.id]));
    // Imports never overwrite confirmed review or authentic evidence. Historical
    // labels stay separate and never become trusted predictions.
    if(old){
      const merged={...v,...old,favorite:old.favorite===true||v.favorite===true,description:old.description||v.description||'',creator:old.creator||v.creator||'',mediaType:old.mediaType||v.mediaType||'unknown',metadataSource:old.metadataSource||v.metadataSource||'',sourceCheckedAt:old.sourceCheckedAt||v.sourceCheckedAt||'',transcript:old.transcript||v.transcript||'',url:old.url||v.url,authentic:old.authentic===true||v.authentic===true,confirmed:old.confirmed===true,status:old.status||v.status||'queued'};
      if((old.source==='legacy-import'||old.source==='official-export')&&v.source)merged.source=v.source;
      for(const [k,value] of Object.entries(v))if(k.startsWith('legacy')&&merged[k]===undefined)merged[k]=value;
      if(v.source==='visible-favorites'){const checked=v.sourceCheckedAt||new Date().toISOString();merged.firstFavoriteSeenAt=old.firstFavoriteSeenAt||old.lastFavoriteSeenAt||checked;merged.lastFavoriteSeenAt=checked;merged.favoriteObservation='seen';merged.favorite=true;if(old.source==='collection-discovery')merged.source='visible-favorites';if(!old.authentic&&(!old.url||old.url.includes('/@_/video/')))merged.url=v.url;if(!old.mediaType||old.mediaType==='unknown')merged.mediaType=v.mediaType;if(old.source==='collection-discovery'&&!old.confirmed&&!old.authentic&&old.status==='needs_content')merged.status='queued';}
      if(v.source==='collection-discovery'){merged.collectionDiscoveryIds=[...new Set([...(old.collectionDiscoveryIds||[]),...(v.collectionDiscoveryIds||[])])];merged.collectionDiscoveredAt=v.collectionDiscoveredAt;}
      store.put({...merged,account:key,kind:'video',id:v.id});
    }else {const checked=v.sourceCheckedAt||new Date().toISOString();store.put({...v,account:key,kind:'video',id:v.id,confirmed:false,status:v.source==='legacy-import'?'review':v.status||'queued',...(v.source==='visible-favorites'?{firstFavoriteSeenAt:checked,lastFavoriteSeenAt:checked,favoriteObservation:'seen'}:{})});}
    count++;
  }
  if(checkpoint)store.put({...checkpoint,account:key,kind:'favoritesImport',id:'current'});
  await completion;return count;
}
export async function reconcileFavorites(a,observedIds,checkpoint){
  // Only call after a current, complete, count-matched scan. Preserve history.
  const observed=new Set(observedIds),rows=await list(a,'video');
  const missing=rows.filter(v=>v.favorite===true&&!observed.has(v.id)&&!v.excluded);
  const key=account(a),c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  for(const v of missing)store.put({...v,favorite:false,favoriteObservation:'not-seen-in-count-matched-scan',prediction:v.prediction?{...v.prediction,automaticEligible:false}:v.prediction,status:v.status==='suggested'?'review':v.status});
  if(checkpoint)store.put({...checkpoint,notObserved:missing.length,account:key,kind:'favoritesImport',id:'current'});
  await completion;
  return missing.length;
}
export async function importHistorical(a,{exclusions=null,photos=null,journal=null}={}){
  const key=account(a),excluded=[],photoRows=[],journalRows=[],membershipRows=[],exceptionRows=[];
  if(exclusions){
    for(const row of exclusions.records){
      const record={account:key,kind:'scopeExclusion',id:row.id,record:row.record,disposition:row.disposition,reason:row.reason,historicalOnly:true,authorization:false};
      excluded.push(record);
      const v=await get(key,'video',row.id);
      if(v)await put(key,'video',row.id,{...v,excluded:true,scopeExcluded:true,exclusionReason:row.reason,status:'excluded'});
      else await put(key,'video',row.id,{id:row.id,url:row.url,favorite:false,authentic:false,confirmed:false,excluded:true,scopeExcluded:true,exclusionReason:row.reason,status:'excluded',source:'legacy-exclusion'});
    }
  }
  if(photos){
    for(const row of photos.rows){
      photoRows.push({account:key,kind:'photoDecision',id:row.id,...row});
      const v=await get(key,'video',row.id);
      if(v)await put(key,'video',row.id,{...v,historicalPhotoDecision:row});
    }
  }
  if(journal){
    for(const row of journal.operations)journalRows.push({account:key,kind:'legacyJournal',id:row.id,...row});
    for(const row of journal.videos)membershipRows.push({account:key,kind:'legacyMembership',id:row.id,...row});
    for(const row of journal.exceptions)exceptionRows.push({account:key,kind:'legacyException',id:row.id,...row});
    await put(key,'legacyAudit','current',{account:key,kind:'legacyAudit',id:'current',summary:journal.summary,audits:journal.audits,historicalOnly:true,authorization:false,nativeWritePerformed:false});
  }
  if(excluded.length)await putMany(key,'scopeExclusion',excluded);
  if(photoRows.length)await putMany(key,'photoDecision',photoRows);
  if(journalRows.length)await putMany(key,'legacyJournal',journalRows);
  if(membershipRows.length)await putMany(key,'legacyMembership',membershipRows);
  if(exceptionRows.length)await putMany(key,'legacyException',exceptionRows);
  return {excluded:excluded.length,photos:photoRows.length,operations:journalRows.length,legacyMemberships:membershipRows.length,exceptions:exceptionRows.length};
}
export async function exportAccount(a){
  const c=await db(),t=c.transaction('records','readonly'),all=await req(t.objectStore('records').getAll());
  const records=all.filter(x=>x.account===account(a)).map(row=>{
    if(row.kind==='video'&&row.manualFrame?.blob instanceof Blob){
      const {blob,...meta}=row.manualFrame;
      return {...row,manualFrame:{...meta,blob:null,notIncludedInJsonBackup:true}};
    }
    if(row.kind==='analysisHistory'&&row.record?.manualFrame?.blob instanceof Blob){const {blob,...meta}=row.record.manualFrame;return {...row,record:{...row.record,manualFrame:{...meta,blob:null,notIncludedInJsonBackup:true}}};}
    return row;
  });
  return {schema:1,account:account(a),exportedAt:new Date().toISOString(),records};
}
export async function deleteAccountData(a){
  const key=account(a),c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  const cursorRequest=store.openCursor();
  cursorRequest.onsuccess=()=>{
    const cursor=cursorRequest.result;
    if(!cursor)return;
    if(cursor.value?.account===key)cursor.delete();
    cursor.continue();
  };
  cursorRequest.onerror=()=>t.abort();
  await completion;
  return true;
}
export async function importBackup(a,backup){
  const key=account(a);
  if(backup?.schema!==1||ownerKey(backup.account)!==key||!Array.isArray(backup.records)||backup.records.length>100000)throw Error('Invalid or different-account backup.');
  const permitted=new Set(['video','collection','journal','scopeExclusion','photoDecision','legacyJournal','legacyMembership','legacyException','legacyAudit','batchRun','favoritesImport','membershipHistory','analysisHistory','archiveAnalysis']);
  const c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  // Backup import is deliberately review-only: do not trust authorization, confidence or native inventory from a file.
  for(const row of backup.records){
    if(row.account!==key||!permitted.has(row.kind)||typeof row.id!=='string')continue;
    if(row.kind==='video'&&validId(row.id)&&videoLink(row.url)?.id===row.id){
      const old=await req(store.get([key,'video',row.id]));if(old)continue;
      const {id,url,description,transcript,ocr,mediaType,legacySuggestion,label,creator,sourceHash}=row;
      store.put({account:key,kind:'video',id,url,description,transcript,ocr,mediaType,legacySuggestion:label||legacySuggestion,creator,sourceHash,favorite:false,authentic:false,confirmed:false,status:'review',source:'backup-import'});
    }else if(row.kind==='collection'&&validId(row.id)&&typeof row.name==='string'){
      const old=await req(store.get([key,'collection',row.id]));if(!old)store.put({account:key,kind:'collection',id:row.id,name:row.name,description:row.description||'',verified:false});
    }else if(row.kind==='journal'&&validId(row.videoId)&&validId(row.collectionId)){
      const old=await req(store.get([key,'journal',row.id]));
      const b=row.before;
      const before=b?.account===key&&b.collectionId===row.collectionId&&b.complete===true&&Array.isArray(b.ids)&&b.ids.every(validId)&&new Set(b.ids).size===b.ids.length?{account:key,collectionId:b.collectionId,ids:b.ids,complete:true}:null;
      const status=['verified','verified_history','already_present'].includes(row.status)?'verified_history':'uncertain';
      if(!old)store.put({account:key,kind:'journal',id:row.id,videoId:row.videoId,collectionId:row.collectionId,status,before,source:'backup-import'});
    }else if(row.kind==='archiveAnalysis'){
      let clean;try{clean=sanitizeArchiveAnalysis(row,key);}catch{continue;}
      if(clean.id===row.id&&!(await req(store.get([key,'archiveAnalysis',clean.id]))))store.add(clean);
    }else if(permitted.has(row.kind)&&row.kind!=='video'&&row.kind!=='collection'&&row.kind!=='journal'&&typeof row.id==='string'&&row.id.length<=200){
      const old=await req(store.get([key,row.kind,row.id]));
      if(!old)store.put({...row,account:key,kind:row.kind,id:row.id,historicalOnly:true,authorization:false,nativeWritePerformed:false});
    }
  }
  await completion;
}

