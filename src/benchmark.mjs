import {validId,videoLink,completeSourceAnalysis,evidenceText,norm,ownerKey,wilsonLower,MIN_CONFIDENCE,sha256} from './core.mjs';

const keys=v=>{const t=norm(evidenceText(v));return [v.creator?'creator:'+ownerKey(v.creator):'',v.sourceHash?'hash:'+v.sourceHash:'',t.length>=12?'text:'+t:'',t.length>=60?'prefix:'+t.slice(0,60):''].filter(Boolean);};
const pct=(n,d)=>d?n/d:null;
export async function makeBenchmark({rows,collections,model=null,currentAnalysisKey=null,limit=60,seed=crypto.randomUUID(),id=crypto.randomUUID(),createdAt=new Date().toISOString(),excludedIds=[]}){
  if(!Number.isSafeInteger(limit)||limit<1||limit>300)throw Error('Choose a sample size between 1 and 300.');
  const categories=collections.filter(c=>validId(c.id)&&typeof c.name==='string'&&c.name.trim()).map(c=>({id:c.id,name:c.name}));
  if(categories.length<2||new Set(categories.map(c=>c.id)).size!==categories.length)throw Error('Sync at least two distinct existing collections first.');
  const allowed=new Set(categories.map(c=>c.id)),parents=new Map(rows.map(v=>[v.id,v.id])),owners=new Map();
  const root=id=>{while(parents.get(id)!==id){parents.set(id,parents.get(parents.get(id)));id=parents.get(id);}return id;};
  for(const v of rows)for(const k of keys(v)){if(owners.has(k)){const a=root(v.id),b=root(owners.get(k));if(a!==b)parents.set(a,b);}else owners.set(k,v.id);}
  const trainingGroups=new Set(rows.filter(v=>v.confirmed).map(v=>root(v.id)));
  const excluded=new Set(excludedIds),candidates=rows.filter(v=>validId(v.id)&&videoLink(v.url)?.id===v.id&&v.favorite===true&&!v.excluded&&!v.confirmed&&!v.favoriteConflict&&v.nativeFavorite!==false&&completeSourceAnalysis(v)&&v.analysisKey&&(!currentAnalysisKey||v.analysisKey===currentAnalysisKey)&&v.prediction&&(evidenceText(v)||Object.keys(v.visual||{}).length)&&allowed.has(v.prediction.collectionId)&&!trainingGroups.has(root(v.id))&&!excluded.has(v.id));
  const ordered=await Promise.all(candidates.map(async v=>({v,hash:await sha256(seed+'|'+v.id)})));
  ordered.sort((a,b)=>a.hash.localeCompare(b.hash)||a.v.id.localeCompare(b.v.id));
  const items=[],used=new Set();
  for(const {v} of ordered){
    const group=root(v.id);if(used.has(group))continue;used.add(group);
    const p=v.prediction,compatible=!!model&&model.validationVersion===3&&model.passed===true&&p.sourceHash===v.sourceHash&&p.modelSignature===model.signature&&v.analysisKey===model.analysisKey&&model.classes?.includes(p.collectionId);
    const confidence=compatible&&Number.isFinite(p.confidence)&&p.confidence>=0&&p.confidence<=1?p.confidence:null;
    items.push({videoId:v.id,url:videoLink(v.url).url,sourceHash:v.sourceHash,analysisKey:v.analysisKey,mediaType:v.mediaType||'unknown',prediction:{collectionId:p.collectionId,confidence,modelSignature:p.modelSignature||null,accepted:compatible&&p.automaticEligible===true&&confidence!==null&&confidence>=MIN_CONFIDENCE},decision:null});
    if(items.length>=limit)break;
  }
  if(!items.length)throw Error('No eligible unseen posts with complete authentic analysis. Analyze new favorites with full evidence first.');
  return {id,schema:1,reviewProtocol:'blind-source-v2',createdAt,seed,requested:limit,eligibleCandidates:candidates.length,activeFavorites:rows.filter(v=>v.favorite&&!v.excluded).length,modelSignature:model?.signature||null,categories,items,method:'seeded group-disjoint sample of fully analyzed unconfirmed favorites; not representative of the whole library',authorizesWrites:false};
}
export function recordBenchmarkDecision(run,videoId,decision,current){
  if(run?.schema!==1||!Array.isArray(run.items))throw Error('No valid benchmark.');
  const item=run.items.find(i=>i.videoId===videoId);
  if(!item||item.decision)throw Error('This benchmark item is missing or already reviewed.');
  if(!['label','ambiguous','unavailable'].includes(decision.kind))throw Error('Choose a collection, ambiguous, or unavailable.');
  if(decision.kind==='label'||decision.kind==='ambiguous'){
    if(current?.id!==videoId||current.sourceHash!==item.sourceHash||(run.reviewProtocol==='blind-source-v2'&&current.analysisKey!==item.analysisKey)||current.excluded||!current.favorite||!completeSourceAnalysis(current))throw Error('The saved evidence changed or is incomplete. Mark unavailable instead of scoring it.');
    if(decision.reviewedAllContent!==true)throw Error('Review the entire original post before recording a decision.');
    if(run.reviewProtocol==='blind-source-v2'&&decision.reviewedWithoutPrediction!==true)throw Error('Review without consulting the prediction.');
  }
  if(decision.kind==='label'&&!run.categories.some(c=>c.id===decision.collectionId))throw Error('Choose one of the frozen existing collections.');
  const recorded={kind:decision.kind,collectionId:decision.kind==='label'?decision.collectionId:null,reviewedAllContent:decision.kind!=='unavailable',reviewedWithoutPrediction:decision.kind!=='unavailable'&&decision.reviewedWithoutPrediction===true,reviewedAt:new Date().toISOString()};
  return {...run,items:run.items.map(x=>x.videoId===videoId?{...x,decision:recorded}:x)};
}
// Completed, locally recorded blind decisions are eligible only as held-out
// evidence. Repeated or conflicting labels cannot inflate the sample.
export function collectBlindLabels(runs,rows,account){
  const current=new Map(rows.map(v=>[v.id,v])),out=new Map(),conflicts=new Set(),reserved=new Map();
  for(const run of runs){
    if(run.account!==account||run.historicalOnly||!Array.isArray(run.items)||!run.items.length)continue;
    for(const i of run.items)if(validId(i.videoId))reserved.set(i.videoId,{videoId:i.videoId,kind:'reserved',sourceHash:i.sourceHash||null,analysisKey:i.analysisKey||null,runId:run.id,collectionId:null,reviewedAt:null});
    if(run.reviewProtocol!=='blind-source-v2'||!run.items.every(i=>i.decision))continue;
    for(const i of run.items){const d=i.decision,v=current.get(i.videoId);
      if(!v||!completeSourceAnalysis(v)||v.sourceHash!==i.sourceHash||v.analysisKey!==i.analysisKey||!i.analysisKey||!Number.isFinite(Date.parse(d.reviewedAt))||!['label','ambiguous','unavailable'].includes(d.kind))continue;
      if(d.kind!=='unavailable'&&(d.reviewedAllContent!==true||d.reviewedWithoutPrediction!==true))continue;
      if(d.kind==='label'&&!run.categories?.some(c=>c.id===d.collectionId))continue;
      const row={videoId:i.videoId,sourceHash:i.sourceHash,analysisKey:i.analysisKey,kind:d.kind,collectionId:d.kind==='label'?d.collectionId:null,runId:run.id,reviewedAt:d.reviewedAt,reviewProtocol:run.reviewProtocol};
      const old=out.get(i.videoId);if(old&&(old.kind!==row.kind||old.collectionId!==row.collectionId)){conflicts.add(i.videoId);continue;}if(!old)out.set(i.videoId,row);
    }
  }
  return [...reserved.values()].map(r=>!conflicts.has(r.videoId)&&out.has(r.videoId)?out.get(r.videoId):r);
}
export function summarizeBenchmark(run){
  const items=run.items||[],reviewed=items.filter(i=>i.decision),scored=reviewed.filter(i=>i.decision.kind==='label'),correct=scored.filter(i=>i.decision.collectionId===i.prediction.collectionId).length,accepted=items.filter(i=>i.prediction.accepted===true),acceptedCorrect=accepted.filter(i=>i.decision?.kind==='label'&&i.decision.collectionId===i.prediction.collectionId).length;
  const byClass={};for(const i of accepted){const c=byClass[i.prediction.collectionId]||{total:0,correct:0};c.total++;c.correct+=Number(i.decision?.kind==='label'&&i.decision.collectionId===i.prediction.collectionId);byClass[i.prediction.collectionId]=c;}
  for(const c of Object.values(byClass)){c.precision=pct(c.correct,c.total);c.lower95=wilsonLower(c.correct,c.total);}
  return {sample:items.length,reviewed:reviewed.length,complete:items.length>0&&reviewed.length===items.length,scored:scored.length,ambiguous:reviewed.filter(i=>i.decision.kind==='ambiguous').length,unavailable:reviewed.filter(i=>i.decision.kind==='unavailable').length,correct,top1Accuracy:pct(correct,scored.length),conservativeAccuracy:pct(correct,items.length),accepted:accepted.length,acceptedCorrect,acceptedCoverage:pct(accepted.length,items.length),acceptedPrecisionConservative:pct(acceptedCorrect,accepted.length),acceptedLower95:accepted.length?wilsonLower(acceptedCorrect,accepted.length):null,byClass,authorizesWrites:false};
}
