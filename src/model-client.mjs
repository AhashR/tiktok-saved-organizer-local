import {MODELS,MODEL_ORIGINS,MEDIA_ORIGINS,TEXT_KEY,VERSION} from './models.mjs';
import {sha256,clean,evidenceText,fullEvidenceText,boundedOcrEvidence,modelTextInput,EVIDENCE_TEXT_LIMIT,hasAudibleSignal,rank,mediaUrlAllowed,isSourceAccessBlock,isSystemicModelError} from './core.mjs';
import Tesseract from './vendor/tesseract.esm.min.js';
export async function grantModels(){return chrome.permissions.request({origins:MODEL_ORIGINS});}
export async function grantMedia(){return chrome.permissions.request({origins:MEDIA_ORIGINS});}
export const allowedMedia=mediaUrlAllowed;
export async function analysisKeyFor(profiles,settings){
  return sha256(JSON.stringify([VERSION,settings.strategy||'adaptive',settings.ocr,settings.speech,settings.vision,settings.deep,profiles.map(p=>[p.id,p.name,p.description||'']).sort((a,b)=>a[0].localeCompare(b[0]))]));
}
export class LocalModels{
  constructor(onProgress=()=>{},device='wasm',{ocrFactory=(...args)=>Tesseract.createWorker(...args),ocrStartupTimeout=180000,ocrTimeout=90000}={}){this.onProgress=onProgress;this.device=device;this.pending=new Map();this.worker=null;this.ocrWorker=null;this.ocrPending=null;this.ocrFactory=ocrFactory;this.ocrStartupTimeout=ocrStartupTimeout;this.ocrTimeout=ocrTimeout;}
  start(){
    if(this.worker)return;
    const w=new Worker(chrome.runtime.getURL('model-worker.mjs'),{type:'module'});
    w.onmessage=({data})=>{
      const task=this.pending.get(data.id);if(!task)return;
      if(data.progress){this.onProgress(data.progress);return;}
      this.pending.delete(data.id);clearTimeout(task.timer);
      if(data.error)task.reject(Error(data.error));else task.resolve(data.result);
    };
    w.onerror=e=>{this.stop(Error(e.message||'Local AI worker failed'));};
    this.worker=w;
  }
  run(action,input,timeout=10*60*1000){
    this.start();
    const id=crypto.randomUUID();
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>this.stop(Error('Local model operation timed out. Resume to retry analysis.')),timeout);
      this.pending.set(id,{resolve,reject,timer});
      try{this.worker.postMessage({id,action,device:this.device,...input});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
    });
  }
  async text(text,prefix='query'){
    const [embedding]=await this.run('text',{texts:[modelTextInput(text,prefix)]});
    if(!Array.isArray(embedding)||!embedding.length||embedding.some(x=>!Number.isFinite(x)))throw Error('Invalid local embedding');
    return embedding;
  }
  vision(image,labels){return this.run('vision',{image,labels});}
  speech(audio){
    if(!(audio instanceof Float32Array)||audio.length===0||audio.length>16000*300)return Promise.reject(Error('Invalid audio length'));
    // Keep the guard at the public model-client boundary as well as in the
    // evidence pipeline. Whisper can hallucinate words from near-silent input.
    if(!hasAudibleSignal(audio))return Promise.resolve('');
    return this.run('speech',{audio});
  }
  // Bound worker initialization and recognition separately. A broken OCR
  // promise must not hold the queue or prevent a safe pause indefinitely.
  waitOCR(task,timeout,onLate){
    if(this.ocrPending)throw Error('OCR operation already running');
    return new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);if(this.ocrPending===cancel)this.ocrPending=null;error?reject(error):resolve(value);};
      const cancel=error=>finish(error);
      const timer=setTimeout(()=>cancel(Error('OCR operation timed out; source requires further review')),timeout);
      this.ocrPending=cancel;
      Promise.resolve().then(task).then(value=>{if(settled){onLate?.(value);return;}finish(null,value);},error=>finish(error));
    });
  }
  async ocr(image){
    try{
      if(!this.ocrWorker){
        this.onProgress({message:'Starting local OCR (English + Dutch)'});
        this.ocrWorker=await this.waitOCR(()=>this.ocrFactory(['eng','nld'],1,{
          workerPath:chrome.runtime.getURL('vendor/ocr/worker.min.js'),
          corePath:chrome.runtime.getURL('vendor/ocr/core/'),
          langPath:chrome.runtime.getURL('vendor/ocr/lang/'),
          workerBlobURL:false,
          cacheMethod:'none',
          logger:m=>this.onProgress({message:'OCR · '+m.status,progress:Math.round((m.progress||0)*100)})
        }),this.ocrStartupTimeout,w=>Promise.resolve(w?.terminate()).catch(()=>{}));
      }
      const worker=this.ocrWorker,result=await this.waitOCR(()=>worker.recognize(image),this.ocrTimeout);
      return clean(result?.data?.text,6000);
    }catch(error){const worker=this.ocrWorker;this.ocrWorker=null;if(worker)Promise.resolve(worker.terminate()).catch(()=>{});throw error;}
  }
  stop(error=Error('Analysis stopped')){
    this.ocrPending?.(error);
    this.worker?.terminate();this.worker=null;
    for(const t of this.pending.values()){clearTimeout(t.timer);t.reject(error);}
    this.pending.clear();
    if(this.ocrWorker){this.ocrWorker.terminate().catch(()=>{});this.ocrWorker=null;}
  }
}
async function boundedBlob(raw,max,types,signal){
  if(!allowedMedia(raw))throw Error('Media is not on an allowed TikTok CDN');
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(Error('Media download timeout')),45000);
  const onAbort=()=>controller.abort(signal.reason);signal?.addEventListener('abort',onAbort,{once:true});
  if(signal?.aborted)controller.abort(signal.reason);
  try{
    const r=await fetch(raw,{credentials:'omit',cache:'no-store',redirect:'follow',referrerPolicy:'no-referrer',signal:controller.signal});
    if(!r.ok||!allowedMedia(r.url))throw Error('Media HTTP '+r.status+' or unexpected origin');
    const mime=(r.headers.get('content-type')||'').split(';')[0].toLowerCase(),size=Number(r.headers.get('content-length'));
    if(!types.some(t=>mime.startsWith(t)))throw Error('Unexpected media type: '+mime);
    if(size>max)throw Error('Media exceeds local safety limit');
    if(!r.body)throw Error('Media stream missing');
    const reader=r.body.getReader(),chunks=[];let total=0;
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;
      if(total>max){await reader.cancel();throw Error('Media exceeds local safety limit');}
      chunks.push(value);
    }
    if(!total)throw Error('Empty media');
    return new Blob(chunks,{type:mime});
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',onAbort);}
}
export async function previewMedia(source,index,signal){
  if(!source?.authentic)throw Error('Verified source is required for preview');
  if(source.mediaType==='photo'){
    if(!Number.isSafeInteger(index)||index<0||index>=source.photoCount)throw Error('Photo index out of range');
    return boundedBlob(source.imageUrls[index],8*1024*1024,['image/jpeg','image/png','image/webp'],signal);
  }
  if(source.mediaType==='video')return boundedBlob(source.videoUrl,100*1024*1024,['video/','application/octet-stream'],signal);
  throw Error('This post does not have a supported preview');
}
async function thumbnail(blob){
  try{const img=await createImageBitmap(blob);try{const scale=Math.min(1,240/Math.max(img.width,img.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);const data=canvas.toDataURL('image/jpeg',.65);return /^data:image\/jpeg;base64,/.test(data)&&data.length<90000?data:null;}finally{img.close();}}catch{return null;}
}
function parseCaptions(raw,maxChars=12000){
  if(/^\s*\{/.test(raw)){
    const j=JSON.parse(raw);
    if(Array.isArray(j.utterances)&&j.utterances.every(x=>typeof x.text==='string'))return clean(j.utterances.map(x=>x.text).join(' '),maxChars);
  }
  if(raw.trimStart().startsWith('WEBVTT')){
    return clean(raw.replace(/\r/g,'').split('\n').map(l=>l.trim()).filter(l=>l&&!/^(WEBVTT|NOTE|STYLE|REGION|\d+$)/.test(l)&&!l.includes('-->')).map(l=>l.replace(/<[^>]+>/g,'')).filter((l,i,a)=>i===0||l!==a[i-1]).join(' '),maxChars);
  }
  return '';
}
const once=(el,event,ms=12000)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>end(Error('Video '+event+' timed out')),ms);
  const success=()=>end(),fail=()=>end(Error('Video decode failed'));
  function end(e){clearTimeout(timer);el.removeEventListener(event,success);el.removeEventListener('error',fail);e?reject(e):resolve();}
  el.addEventListener(event,success,{once:true});el.addEventListener('error',fail,{once:true});
});
async function frames(blob,count=6,signal){
  const url=URL.createObjectURL(blob),v=document.createElement('video');v.preload='auto';v.muted=true;v.playsInline=true;
  try{
    const loaded=once(v,'loadeddata');v.src=url;await loaded;
    if(!Number.isFinite(v.duration)||v.duration<=0||!v.videoWidth||!v.videoHeight)throw Error('Video duration or resolution unknown');
    const out=[],c=document.createElement('canvas'),s=Math.min(1,768/Math.max(v.videoWidth,v.videoHeight));
    c.width=Math.max(1,Math.round(v.videoWidth*s));c.height=Math.max(1,Math.round(v.videoHeight*s));
    const ctx=c.getContext('2d',{alpha:false});
    for(let i=0;i<count;i++){
      if(signal?.aborted)throw signal.reason;
      const t=Math.min(Math.max(0,v.duration-.05),v.duration*(i+.5)/count);
      if(Math.abs(v.currentTime-t)>.01){const seek=once(v,'seeked');v.currentTime=t;await seek;}
      ctx.drawImage(v,0,0,c.width,c.height);
      const image=await new Promise(r=>c.toBlob(r,'image/jpeg',.88));if(image)out.push(image);
    }
    return out;
  }finally{v.pause();v.removeAttribute('src');v.load();URL.revokeObjectURL(url);}
}
async function mono16k(blob){
  const audio=new AudioContext();
  try{
    const decoded=await audio.decodeAudioData(await blob.arrayBuffer());
    if(!Number.isFinite(decoded.duration)||decoded.duration<=0||decoded.duration>300)throw Error('Audio is longer than the 5-minute preview limit');
    const context=new OfflineAudioContext(1,Math.ceil(decoded.duration*16000),16000),source=context.createBufferSource();
    source.buffer=decoded;source.connect(context.destination);source.start();
    const out=await context.startRendering();return new Float32Array(out.getChannelData(0));
  }finally{await audio.close();}
}
function visualLabels(profiles){
  // Include IDs in the internal mapping, not in the model label prompt.
  const used=new Set();
  return profiles.map(p=>{
    const label=clean(p.name+(p.description?' : '+p.description:''),250);
    if(!label||used.has(label))throw Error('Collection profiles have duplicate visual descriptions');
    used.add(label);return {id:p.id,label};
  });
}
export async function analyzeEvidence(source,profiles,settings,models,signal,onProgress=()=>{},{forceFull=false}={}){
  if(!source?.authentic||!source.id)throw Error('No verified source');
  const output={description:clean(source.description),creator:source.creator,mediaType:source.mediaType,authentic:true,sourceCheckedAt:source.checkedAt,sourceHash:'',transcript:'',ocr:'',visual:{},analysisIssues:[],mediaHashes:[]};
  const warn=e=>{
    if(isSourceAccessBlock(e)||isSystemicModelError(e))throw e;
    output.analysisIssues.push(String(e.message||e).slice(0,250));
  };
  const guard=()=>{if(signal?.aborted)throw signal.reason;};
  if(source.descriptionTruncated===true||(typeof source.description==='string'&&source.description.trim().length>12000))warn('Native description exceeds stored text limit; full-source review is required.');
  const track=source.captionTracks?.find(t=>/^(en|nl)(?:[-_]|$)/i.test(t.language))||source.captionTracks?.[0];
  if(track){
    try{
      const blob=await boundedBlob(track.url,512*1024,['text/','application/json','application/octet-stream'],signal);
      const fullText=parseCaptions(await blob.text(),Infinity);
      output.transcript=clean(fullText);if(fullText.length>12000)warn('Native caption track exceeds stored text limit; full-track review is required.');
      if(output.transcript)output.transcriptSource='TikTok captions';
      output.mediaHashes.push(await sha256(await blob.arrayBuffer()));
    }catch(e){guard();warn(e);}
  }
  const strategy=settings.strategy||'adaptive',earlyText=evidenceText(output);
  output.analysisDepth='full';
  if(!forceFull&&(strategy==='text'||(strategy==='adaptive'&&source.mediaType==='video'&&earlyText.length>=60))){
    guard();if(earlyText){onProgress({message:'Text-first local analysis'});output.embedding=await models.text(earlyText);output.embeddingKey=TEXT_KEY;}
    const ranking=rank(output,profiles),strong=ranking.length>=2&&ranking[0].score>=.72&&ranking[0].score-ranking[1].score>=.15;
    if(strategy==='text'||strong){
      output.analysisDepth='text-triage';if(source.mediaType==='photo')output.photoCoverage={expected:source.photoCount||0,fetched:0,analyzed:0,complete:false};
      output.sourceHash=await sha256(JSON.stringify([source.id,output.creator,output.description,output.transcript,output.mediaHashes]));output.analysisKey=await analysisKeyFor(profiles,settings);return output;
    }
  }
  const needImages=settings.ocr||settings.vision,needAudio=settings.speech&&source.mediaType==='video'&&!output.transcript;
  if(!settings.ocr||!settings.vision||(source.mediaType==='video'&&!settings.speech))warn('A required evidence modality is disabled; classification remains review-only.');
  let media=null,images=[],capturedFrames=0;
  if(source.mediaType==='photo'&&needImages){
    for(let i=0;i<source.photoCount;i++){
      guard();onProgress({message:'Photo '+(i+1)+' / '+source.photoCount});
      try{const b=await boundedBlob(source.imageUrls[i],8*1024*1024,['image/jpeg','image/png','image/webp'],signal);images.push(b);output.mediaHashes.push(await sha256(await b.arrayBuffer()));}
      catch(e){guard();warn(e);}
    }
    if(images.length!==source.photoCount)warn('Not all carousel slides were available.');
  }else if(source.mediaType==='video'&&(needImages||needAudio)){
    try{
      onProgress({message:'Downloading video temporarily for on-device analysis'});
      media=await boundedBlob(source.videoUrl,100*1024*1024,['video/','application/octet-stream'],signal);
      output.mediaHashes.push(await sha256(await media.arrayBuffer()));
    }catch(e){guard();warn(e);}
    if(media&&needImages){try{images=await frames(media,settings.deep?10:4,signal);capturedFrames=images.length;if(capturedFrames!==(settings.deep?10:4))warn('Not every required video frame was captured.');}catch(e){guard();warn(e);}}
    if(!images.length&&needImages&&source.cover){
      try{images=[await boundedBlob(source.cover,8*1024*1024,['image/jpeg','image/png','image/webp'],signal)];output.mediaHashes.push(await sha256(await images[0].arrayBuffer()));warn('Only the video cover was available, not frames.');}catch(e){guard();warn(e);}
    }
  }
  const nativeImageCount=images.length;
  if(source.mediaType==='photo')output.photoCoverage={expected:source.photoCount||0,fetched:nativeImageCount,analyzed:0,complete:false};
  if(source.mediaType==='video')output.videoCoverage={expectedFrames:settings.deep?10:4,capturedFrames,analyzedFrames:0,mediaDownloaded:!!media,audioEvidence:null,complete:false};
  if(images.length)output.thumbnail=await thumbnail(images[0]);
  if(needImages&&source.manualFrame?.blob instanceof Blob){
    images.push(source.manualFrame.blob);
    if(source.manualFrame.sha256)output.mediaHashes.push(source.manualFrame.sha256);
    output.manualFrameUsed=true;
  }
  if(needAudio&&media){
    guard();try{onProgress({message:'Extracting speech locally'});const audio=await mono16k(media);if(hasAudibleSignal(audio)){const text=await models.speech(audio);output.transcript=clean(text);if(typeof text==='string'&&text.trim().length>12000)warn('Speech transcript exceeds stored text limit; full-track review is required.');if(output.transcript)output.transcriptSource='Local Whisper';}else warn('Near-silent audio; transcription suppressed.');}catch(e){guard();warn(e);}
  }
  if(needAudio&&!output.transcript)warn('Speech was not available or could not be decoded.');
  const ocrTexts=[],visualScores={};let visualCount=0;
  let labels=[];if(settings.vision&&profiles.length>=2){try{labels=visualLabels(profiles);}catch(e){warn(e);}}
  if(needImages&&!images.length)warn('No local image evidence could be processed.');
  for(let i=0;i<images.length;i++){
    guard();onProgress({message:'Analyzing image '+(i+1)+' / '+images.length});
    let imageOk=!!(settings.ocr||labels.length);
    if(settings.ocr){try{const text=await models.ocr(images[i]);if(text)ocrTexts.push(text);}catch(e){guard();if(/OCR operation timed out/i.test(String(e.message||e)))throw e;warn(e);imageOk=false;}}
    if(labels.length){
      try{
        const r=await models.vision(images[i],labels.map(x=>x.label));
        for(const x of labels){const score=r.find(y=>y.label===x.label)?.score;if(Number.isFinite(score))visualScores[x.id]=(visualScores[x.id]||0)+score;else{imageOk=false;warn('Visual model returned incomplete collection scores.');}}
        visualCount++;
      }catch(e){guard();warn(e);imageOk=false;}
    }
    if(settings.vision&&!labels.length)imageOk=false;
    if(output.photoCoverage&&i<nativeImageCount&&imageOk)output.photoCoverage.analyzed++;
    if(output.videoCoverage&&i<capturedFrames&&imageOk)output.videoCoverage.analyzedFrames++;
  }
  const ocr=boundedOcrEvidence(ocrTexts);output.ocr=ocr.text;
  if(!ocr.complete)warn('OCR exceeds stored text limit; full-source review is required.');
  const combinedChars=fullEvidenceText(output).length;
  if(combinedChars>EVIDENCE_TEXT_LIMIT)warn('Combined evidence exceeds local text limit; full-source review is required.');
  output.textCoverage={ocrSourceChars:ocr.sourceChars,combinedChars,complete:ocr.complete&&combinedChars<=EVIDENCE_TEXT_LIMIT&&!output.analysisIssues.some(x=>/stored text limit|local text limit/.test(x))};
  if(output.photoCoverage){const c=output.photoCoverage;c.complete=c.expected>0&&c.fetched===c.expected&&c.analyzed===c.expected;if(!c.complete)warn('Carousel coverage is incomplete; classification remains review-only.');}
  if(output.videoCoverage){const c=output.videoCoverage;c.audioEvidence=output.transcriptSource==='TikTok captions'?'native-captions':output.transcriptSource==='Local Whisper'?'local-speech':null;c.complete=c.mediaDownloaded&&c.capturedFrames===c.expectedFrames&&c.analyzedFrames===c.expectedFrames&&!!c.audioEvidence&&settings.ocr&&settings.vision&&settings.speech&&output.analysisIssues.length===0;if(!c.complete)warn('Video frame/audio coverage is incomplete; classification remains review-only.');}
  if(visualCount)output.visual=Object.fromEntries(Object.entries(visualScores).map(([id,total])=>[id,total/visualCount]));
  output.sourceHash=await sha256(JSON.stringify([source.id,output.creator,output.description,output.transcript,output.ocr,output.mediaHashes]));
  output.analysisKey=await analysisKeyFor(profiles,settings);
  const text=evidenceText(output);
  if(text&&!(text===earlyText&&output.embedding?.length)){
    guard();output.embedding=await models.text(text);output.embeddingKey=TEXT_KEY;
  }
  return output;
}
export async function captureNativeEvidence(source,signal,onProgress=()=>{}){
  if(!source?.authentic||!source.id)throw Error('No verified TikTok source.');
  const result={id:source.id,creator:source.creator,description:clean(source.description),mediaType:source.mediaType,photoCount:source.photoCount||0,checkedAt:source.checkedAt,sourceUrl:source.resolvedUrl,captionText:'',captionHash:null,slides:[],cover:null};
  const track=source.captionTracks?.find(t=>/^(en|nl)(?:[-_]|$)/i.test(t.language))||source.captionTracks?.[0];
  if(track){
    const blob=await boundedBlob(track.url,512*1024,['text/','application/json','application/octet-stream'],signal);
    const bytes=new Uint8Array(await blob.arrayBuffer());
    result.captionText=parseCaptions(new TextDecoder().decode(bytes));
    result.captionHash=await sha256(bytes);
    result.captionLanguage=clean(track.language,40);
  }
  let total=0;
  if(source.mediaType==='photo'){
    for(let i=0;i<source.photoCount;i++){
      if(signal?.aborted)throw signal.reason;
      onProgress({message:'Exporting original photo slide '+(i+1)+' / '+source.photoCount});
      const blob=await boundedBlob(source.imageUrls[i],8*1024*1024,['image/jpeg','image/png','image/webp'],signal);
      const bytes=new Uint8Array(await blob.arrayBuffer());total+=bytes.byteLength;
      if(total>100*1024*1024)throw Error('One carousel exceeds the 100 MB evidence-pack limit.');
      result.slides.push({name:'slide-'+String(i+1).padStart(2,'0')+'.'+(blob.type==='image/png'?'png':blob.type==='image/webp'?'webp':'jpg'),mime:blob.type,sha256:await sha256(bytes),bytes});
    }
    if(result.slides.length!==source.photoCount)throw Error('Not every original carousel slide could be exported.');
  }else if(source.cover){
    const blob=await boundedBlob(source.cover,8*1024*1024,['image/jpeg','image/png','image/webp'],signal);
    const bytes=new Uint8Array(await blob.arrayBuffer());total+=bytes.byteLength;
    result.cover={name:'cover.'+(blob.type==='image/png'?'png':blob.type==='image/webp'?'webp':'jpg'),mime:blob.type,sha256:await sha256(bytes),bytes};
  }
  return result;
}

