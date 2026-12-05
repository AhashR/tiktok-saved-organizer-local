export const SCHEMA = 1;
export const MIN_CONFIDENCE = 0.90;
export const TARGET_PRECISION = 0.95;
export const ID = /^\d{8,22}$/;
export const validId = x => typeof x === 'string' && ID.test(x);
export const ownerKey = x => String(x || '').trim().replace(/^@/,'').toLowerCase();
export const validOwner = x => /^[a-z0-9._]{1,40}$/.test(ownerKey(x)) && ownerKey(x) !== '_';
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
const keyNorm=k=>k.toLowerCase().replace(/[^a-z0-9]/g,'');
const favoriteKey=k=>/^(?:favorite|favourite)(?:video|videos|videolist|videolists|post|posts|postlist)$/.test(keyNorm(k));
export function parseFavoriteExport(data) {
  const found=new Map(), stack=[{value:data,target:false,depth:0}], visited=new Set();
  let matchedSection=false,skipped=0;
  while(stack.length){
    const {value,target,depth}=stack.pop();
    if(!value||typeof value!=='object'||depth>35||visited.has(value))continue;
    visited.add(value);
    if(Array.isArray(value)){
      if(target){
        for(const row of value){
          if(!row||typeof row!=='object'){skipped++;continue;}
          const fields=[row,...Object.values(row).filter(x=>x&&typeof x==='object'&&!Array.isArray(x))];
          let link=null,savedAt='';
          for(const obj of fields)for(const [k,v] of Object.entries(obj)){
            if(typeof v!=='string')continue;
            if(/^(date|savedat|createdat|addedat)$/.test(keyNorm(k)))savedAt=clean(v,100);
            if(/link|url|video/.test(keyNorm(k)))link ||= videoLink(v);
          }
          if(link)found.set(link.id,{...link,savedAt,source:'official-export',favorite:true});
          else skipped++;
        }
      } else for(const child of value)stack.push({value:child,target:false,depth:depth+1});
    } else for(const [k,child] of Object.entries(value)){
      const match=favoriteKey(k); if(match)matchedSection=true;
      stack.push({value:child,target:target||match,depth:depth+1});
    }
  }
  return {videos:[...found.values()],matchedSection,skipped};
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
    const ids=[...new Set((Array.isArray(row.ids)?row.ids:row.videoId?[row.videoId]:[]).map(String).filter(validId))];
    if(!ids.length)continue;
    operations.push({id:clean(row.id||key,100),videoIds:ids,collection:clean(row.collection,200),status:clean(row.status,80)||'unknown',reservedAt:clean(row.reservedAt,100),verifiedAt:clean(row.verifiedAt,100),beforeCount:Number.isSafeInteger(row.beforeCount)?row.beforeCount:null,afterCount:Number.isSafeInteger(row.afterCount)?row.afterCount:null,record:historicalClone(row,100000),historicalOnly:true,authorization:false,nativeWritePerformed:false});
  }
  const videos=data.videos&&typeof data.videos==='object'?Object.entries(data.videos).map(([id,row])=>({id,record:historicalClone(row,100000),historicalOnly:true,authorization:false})):[],exceptions=data.exceptions&&typeof data.exceptions==='object'?Object.entries(data.exceptions).map(([id,row])=>({id,record:historicalClone(row,100000),historicalOnly:true,authorization:false})):[];
  const audits={currentNativeMembershipAudit:historicalClone(data.currentNativeMembershipAudit,500000),currentNativeMembershipAuditHistory:historicalClone(data.currentNativeMembershipAuditHistory,2000000),currentLegacyMembershipAudit:historicalClone(data.currentLegacyMembershipAudit,500000),profileInventoryAuditHistory:historicalClone(data.profileInventoryAuditHistory,1000000),currentProfileInventoryAudit:historicalClone(data.currentProfileInventoryAudit,500000)};
  return {version:data.version,operations,videos,exceptions,audits,summary:{operations:operations.length,verified:operations.filter(x=>x.status==='verified').length,uncertain:operations.filter(x=>x.status==='uncertain').length,reconciled:operations.filter(x=>x.status==='reconciled').length,videoRecords:videos.length,exceptions:exceptions.length},historicalOnly:true,authorization:false,nativeWritePerformed:false};
}
export function inventoryStatus(snapshot,account,now=Date.now(),ttl=15*60*1000){
  if(!snapshot||ownerKey(snapshot.account)!==ownerKey(account))return {ok:false,reason:'Wrong or missing account'};
  const {cards,api,reported,apiTotal,complete,checkedAt}=snapshot;
  if(!Array.isArray(cards)||!Array.isArray(api)||!Number.isSafeInteger(reported)||reported<0||!Number.isSafeInteger(apiTotal)||apiTotal!==reported||cards.length!==reported||api.length!==reported||complete!==true)
    return {ok:false,reason:'Incomplete collection inventory'};
  const valid=rows=>rows.every(c=>validId(c.id)&&typeof c.name==='string'&&c.name.trim()&&Number.isSafeInteger(c.count)&&c.count>=0)&&new Set(rows.map(c=>c.id)).size===rows.length;
  if(!valid(cards)||!valid(api)||!cards.every(c=>api.some(a=>a.id===c.id&&a.name===c.name&&a.count===c.count)))return {ok:false,reason:'Collection identities or counts disagree'};
  const time=Date.parse(checkedAt); if(!Number.isFinite(time)||time>now+1000||now-time>ttl)return {ok:false,reason:'Inventory expired'};
  if(snapshot.ownProfile!==true)return {ok:false,reason:'Own account not independently established'};
  return {ok:true,reason:'Collection inventory verified'};
}
export function exactAddition(before,after,id){
  if(!validId(id)||!Array.isArray(before?.ids)||!Array.isArray(after?.ids)||before.complete!==true||after.complete!==true||
    before.collectionId!==after.collectionId||before.account!==after.account||before.ids.some(x=>!validId(x))||after.ids.some(x=>!validId(x)))return false;
  const a=new Set(before.ids), b=new Set(after.ids);
  return a.size===before.ids.length&&b.size===after.ids.length&&!a.has(id)&&b.size===a.size+1&&b.has(id)&&[...a].every(x=>b.has(x));
}
export function placementGate({snapshot,account,video,collection,prediction,model,journal=[],authorization,now=Date.now()}){
  const inv=inventoryStatus(snapshot,account,now); if(!inv.ok)return inv;
  if(authorization!==true)return {ok:false,reason:'No explicit authorization'};
  if(!video||video.favorite!==true||video.authentic!==true||!validId(video.id))return {ok:false,reason:'Favorite identity or evidence missing'};
  if(!collection||!snapshot.api.some(c=>c.id===collection.id&&c.name===collection.name))return {ok:false,reason:'Collection not verified'};
  if(journal.some(j=>['reserved','uncertain'].includes(j.status)))return {ok:false,reason:'Unresolved operation'};
  if(journal.some(j=>j.videoId===video.id&&j.collectionId===collection.id&&['verified','verified_history','uncertain','reserved','already_present'].includes(j.status)))return {ok:false,reason:'Operation already exists'};
  if(prediction?.collectionId!==collection.id||prediction?.modelSignature!==model?.signature||!Number.isFinite(prediction?.confidence)||prediction.confidence<MIN_CONFIDENCE||model?.passed!==true||!model.classes?.includes(collection.id))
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
export function evidenceText(v){return [v.description,v.transcript,v.ocr].filter(x=>typeof x==='string'&&x.trim()).join('\n').slice(0,24000);}
export function rank(video,profiles,training=[],weights={text:.60,neighbors:.30,lexical:.10,visual:.25}){
  if(!profiles.length)return [];
  const text=evidenceText(video);
  if(!text.trim()&&!(video.visual&&Object.keys(video.visual).length))return [];
  const vec=video.embedding;
  return profiles.map(p=>{
    const candidates=training.filter(e=>e.label===p.id&&e.id!==video.id&&e.embedding?.length===vec?.length);
    const similarities=vec?candidates.map(e=>unit((cosine(vec,e.embedding)+1)/2)).sort((a,b)=>b-a).slice(0,5):[];
    const components=[];
    if(vec&&p.embedding?.length===vec.length)components.push([unit((cosine(vec,p.embedding)+1)/2),weights.text]);
    if(similarities.length)components.push([similarities.reduce((a,b)=>a+b,0)/similarities.length,weights.neighbors]);
    if(text)components.push([overlap(text,p.name+' '+(p.description||'')),weights.lexical]);
    if(Number.isFinite(video.visual?.[p.id]))components.push([unit(video.visual[p.id]),weights.visual]);
    const denom=components.reduce((s,x)=>s+x[1],0);
    return {collectionId:p.id,name:p.name,score:denom?components.reduce((s,x)=>s+x[0]*x[1],0)/denom:0,examples:candidates.length};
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
export function groupedSplit(rows){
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
  const result={train:[],tune:[],calibration:[],test:[]};
  for(const group of members.values()){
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
export function validateModel(rows,profiles,signature,analysisKey){
  const eligible=rows.filter(v=>v.confirmed===true&&v.authentic===true&&v.analysisKey===analysisKey&&v.embedding?.length&&v.sourceHash&&!(v.analysisIssues||[]).length&&profiles.some(p=>p.id===v.label));
  const split=groupedSplit(eligible),train=split.train;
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
  const classes=Object.entries(test.classes).filter(([,v])=>v.total>=5&&v.correct/v.total>=TARGET_PRECISION).map(([k])=>k);
  // Unrepresented classes remain review-only. Require enough independent accepted cases.
  const passed=test.total>=30&&test.correct/test.total>=TARGET_PRECISION&&wilsonLower(test.correct,test.total)>=MIN_CONFIDENCE&&classes.length>0;
  return {signature,analysisKey,weights,bins,test,classes,passed,trainIds:train.map(v=>v.id),counts:Object.fromEntries(Object.entries(split).map(([k,v])=>[k,v.length])),checkedAt:new Date().toISOString()};
}
export function predict(v,profiles,rows,model,signature){
  const compatible=!!model&&model.signature===signature&&model.analysisKey===v.analysisKey;
  const training=compatible?rows.filter(x=>model.trainIds.includes(x.id)):rows.filter(x=>x.confirmed&&x.authentic);
  const ranking=rank(v,profiles,training,compatible?model.weights:undefined);
  const quality=qualityOf(ranking),best=ranking[0];
  const confidence=compatible&&quality!==null&&best?.examples>=3?model.bins[binOf(quality)]?.confidence??null:null;
  return {collectionId:best?.collectionId||null,ranking:ranking.slice(0,5),confidence,quality,modelSignature:compatible?signature:null,automaticEligible:!!(compatible&&model.passed&&model.classes.includes(best?.collectionId)&&confidence>=MIN_CONFIDENCE&&v.authentic&&v.favorite&&v.sourceHash&&!(v.analysisIssues||[]).length)};
}
export async function sha256(value){
  const bytes=typeof value==='string'?new TextEncoder().encode(value):value;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function modelSignature(profiles,rows){
  const p=profiles.map(x=>[x.id,x.name,x.description||'',x.embeddingKey||'']).sort((a,b)=>a[0].localeCompare(b[0]));
  const t=rows.filter(x=>x.confirmed&&x.authentic).map(x=>[x.id,x.label,x.sourceHash||'',x.embeddingKey||'',x.analysisKey||'']).sort((a,b)=>a[0].localeCompare(b[0]));
  return sha256(JSON.stringify([p,t]));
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
