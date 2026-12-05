import {validOwner,ownerKey,validId,videoLink} from './core.mjs';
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
export async function mergeVideos(a,rows){
  const prior=new Map((await list(a,'video')).map(v=>[v.id,v]));
  const result=[];
  for(const v of rows){
    if(!validId(v.id)||videoLink(v.url)?.id!==v.id)continue;
    const old=prior.get(v.id);
    // Import and scanning never overwrite confirmed review, source evidence or prior journal.
    result.push(old?{...old,favorite:old.favorite===true||v.favorite===true,description:old.description||v.description||'',url:old.url||v.url}:{...v,confirmed:false,status:'queued'});
  }
  await putMany(a,'video',result);return result.length;
}
export async function exportAccount(a){
  const c=await db(),t=c.transaction('records','readonly'),all=await req(t.objectStore('records').getAll());
  return {schema:1,account:account(a),exportedAt:new Date().toISOString(),records:all.filter(x=>x.account===account(a))};
}
export async function importBackup(a,backup){
  const key=account(a);
  if(backup?.schema!==1||ownerKey(backup.account)!==key||!Array.isArray(backup.records)||backup.records.length>100000)throw Error('Invalid or different-account backup.');
  const permitted=new Set(['video','collection','journal','inventory','setting','model']);
  const c=await db(),t=c.transaction('records','readwrite'),completion=done(t),store=t.objectStore('records');
  // Backup import is deliberately review-only: do not trust authorization, confidence or native inventory from a file.
  for(const row of backup.records){
    if(row.account!==key||!permitted.has(row.kind)||typeof row.id!=='string')continue;
    if(row.kind==='video'&&validId(row.id)&&videoLink(row.url)?.id===row.id){
      const old=await req(store.get([key,'video',row.id]));if(old)continue;
      const {id,url,description,transcript,ocr,mediaType,legacySuggestion,label,creator,sourceHash}=row;
      store.put({account:key,kind:'video',id,url,description,transcript,ocr,mediaType,legacySuggestion:label||legacySuggestion,creator,sourceHash,favorite:false,authentic:false,confirmed:false,status:'queued',source:'backup-import'});
    }else if(row.kind==='collection'&&validId(row.id)&&typeof row.name==='string'){
      const old=await req(store.get([key,'collection',row.id]));if(!old)store.put({account:key,kind:'collection',id:row.id,name:row.name,description:row.description||'',verified:false});
    }else if(row.kind==='journal'&&validId(row.videoId)&&validId(row.collectionId)){
      const old=await req(store.get([key,'journal',row.id]));
      const b=row.before;
      const before=b?.account===key&&b.collectionId===row.collectionId&&b.complete===true&&Array.isArray(b.ids)&&b.ids.every(validId)&&new Set(b.ids).size===b.ids.length?{account:key,collectionId:b.collectionId,ids:b.ids,complete:true}:null;
      const status=['verified','verified_history','already_present'].includes(row.status)?'verified_history':'uncertain';
      if(!old)store.put({account:key,kind:'journal',id:row.id,videoId:row.videoId,collectionId:row.collectionId,status,before,source:'backup-import'});
    }
  }
  await completion;
}
