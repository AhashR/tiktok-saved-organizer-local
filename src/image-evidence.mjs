import {clean,boundedOcrEvidence,isSourceAccessBlock,isSystemicModelError} from './core.mjs';

// Keep raw recognized text until the single, explicit aggregate OCR limit.
export function recognizedOcrText(result){
  return typeof result?.data?.text==='string'?result.data.text.trim():'';
}
export function visualLabels(profiles){
  const used=new Set();
  return profiles.map(p=>{
    const label=clean(p.name+(p.description?' : '+p.description:''),250);
    if(!label||used.has(label))throw Error('Collection profiles have duplicate visual descriptions');
    used.add(label);return {id:p.id,label};
  });
}
// Shared by the browser source analyzer and an offline, historical-only
// runner. A successful image requires every requested modality.
export async function analyzeImages(images,profiles,settings,models,{signal,onProgress=()=>{},warn=()=>{},guard=()=>{}}={}){
  const check=()=>{if(signal?.aborted)throw signal.reason;guard();};
  const report=e=>{check();if(isSourceAccessBlock(e)||isSystemicModelError(e))throw e;warn(e);};
  let labels=[];
  if(settings.vision&&profiles.length>=2){try{labels=visualLabels(profiles);}catch(e){report(e);}}
  if((settings.ocr||settings.vision)&&!images.length)report(Error('No local image evidence could be processed.'));
  const texts=[],scores={},completed=[];let visualCount=0;
  for(let i=0;i<images.length;i++){
    check();onProgress({message:'Analyzing image '+(i+1)+' / '+images.length});
    let ok=!!(settings.ocr||labels.length);
    if(settings.ocr){try{const text=await models.ocr(images[i]);if(text)texts.push(text);}catch(e){report(e);ok=false;}}
    if(labels.length){
      try{
        const r=await models.vision(images[i],labels.map(x=>x.label));
        if(!Array.isArray(r)||r.length!==labels.length||new Set(r.map(x=>x.label)).size!==labels.length)throw Error('Visual model returned incomplete collection scores.');
        const byLabel=new Map(r.map(x=>[x.label,x.score]));
        if(labels.some(x=>!Number.isFinite(byLabel.get(x.label))||byLabel.get(x.label)<0||byLabel.get(x.label)>1))throw Error('Visual model returned incomplete collection scores.');
        for(const x of labels)scores[x.id]=(scores[x.id]||0)+byLabel.get(x.label);
        visualCount++;
      }catch(e){report(e);ok=false;}
    }
    if(settings.vision&&!labels.length)ok=false;
    completed.push(ok);
  }
  check();
  return {ocr:boundedOcrEvidence(texts),visual:visualCount?Object.fromEntries(Object.entries(scores).map(([id,total])=>[id,total/visualCount])):{},completed};
}
