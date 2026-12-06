import {validId,validOwner,ownerKey,sha256} from './core.mjs';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&v.length<=40;
const types=new Set(['archived-caption-track-only','complete-archived-carousel','complete-pinned-archived-carousel']);
// A checksum detects accidental corruption, not authenticity.
export function sanitizeArchiveAnalysis(row,account){
  if(!validOwner(account)||!row||!validId(row.videoId)||!hash(row.manifestSha256)||!hash(row.rowSha256)||!hash(row.resultSha256)||!stamp(row.checkedAt)||!types.has(row.coverage))throw Error('Invalid historical source binding');
  const slides=row.slideHashes,caption=row.subtitleSha256;
  if(!Array.isArray(slides)||slides.length>200||!slides.every(hash)||!(caption===null||hash(caption)))throw Error('Invalid archived media hashes');
  if(row.coverage==='archived-caption-track-only'?(slides.length!==0||!caption):(!slides.length||caption!==null))throw Error('Inconsistent archived media coverage');
  if(!Array.isArray(row.ranking)||row.ranking.length<1||row.ranking.length>200||new Set(row.ranking.map(r=>r?.collectionId)).size!==row.ranking.length||row.ranking.some(r=>!validId(r?.collectionId)||!Number.isFinite(r.score)||r.score<0||r.score>1))throw Error('Invalid historical ranking');
  const ranking=row.ranking.map(r=>({collectionId:r.collectionId,score:r.score}));
  if(ranking.some((r,i)=>i>0&&r.score>ranking[i-1].score))throw Error('Unordered historical ranking');
  if(typeof row.model!=='string'||!row.model.trim()||row.model.length>300)throw Error('Invalid model identifier');
  if(!Array.isArray(row.targetCollectionIds)||row.targetCollectionIds.length>200||new Set(row.targetCollectionIds).size!==row.targetCollectionIds.length||!row.targetCollectionIds.every(id=>ranking.some(r=>r.collectionId===id)))throw Error('Invalid historical target scope');
  const rankingScope=row.rankingScope??'archived-profile-set',parentResultSha256=row.parentResultSha256??null;
  if(!['archived-profile-set','historical-target-only'].includes(rankingScope)||!(parentResultSha256===null||hash(parentResultSha256))||(rankingScope==='historical-target-only'&&(parentResultSha256===null||row.targetCollectionIds.length!==ranking.length)))throw Error('Invalid historical ranking provenance');
  return {account:ownerKey(account),kind:'archiveAnalysis',id:row.videoId+':'+row.resultSha256,videoId:row.videoId,manifestSha256:row.manifestSha256,rowSha256:row.rowSha256,resultSha256:row.resultSha256,checkedAt:row.checkedAt,coverage:row.coverage,slideHashes:[...slides],subtitleSha256:caption,ranking,targetCollectionIds:[...row.targetCollectionIds],rankingScope,parentResultSha256,model:row.model,historicalOnly:true,authentic:false,currentFavoriteVerified:false,authorization:false,authorizesWrites:false,automaticEligible:false,independentReview:false,humanAttestation:false,confidence:null};
}
export async function parseArchiveAnalysisPack(pack,account){
  if(pack?.schema!=='historical-archive-analysis-v1'||!validOwner(account)||pack.account!==ownerKey(account)||!Array.isArray(pack.rows)||pack.rows.length<1||pack.rows.length>10000||!hash(pack.rowsSha256)||await sha256(JSON.stringify(pack.rows))!==pack.rowsSha256)throw Error('Invalid historical analysis pack, account or checksum');
  const rows=pack.rows.map(row=>sanitizeArchiveAnalysis(row,account));
  if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('Duplicate historical result identity');
  return rows;
}
