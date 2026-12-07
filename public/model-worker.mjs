import * as transformers from './vendor/transformers.min.js';
const {env,RawImage}=transformers;
import {MODELS} from './models.mjs';
import {hasAudibleSignal,MODEL_TEXT_LIMIT} from './core.mjs';
import {embedWholeText} from './text-embedding.mjs';
import {loadPinnedPipeline} from './pinned-pipeline.mjs';
import {readPinnedBrowserJson} from './browser-model-assets.mjs';
env.allowLocalModels=false;
env.allowRemoteModels=true;
env.remoteHost='https://huggingface.co/';
env.useBrowserCache=true;
env.useWasmCache=false;
if(env.backends?.onnx?.wasm){
  env.backends.onnx.wasm.wasmPaths=new URL('./vendor/ort/',self.location.href).href;
  env.backends.onnx.wasm.numThreads=1;
  env.backends.onnx.wasm.proxy=false;
}
const pipelines=new Map();
let busy=false;
const report=(id,value)=>self.postMessage({id,progress:value});
async function load(kind,preferred,id){
  const model=MODELS[kind];
  if(!model)throw Error('Unknown model');
  const key=kind+'|'+preferred;
  if(pipelines.has(key))return pipelines.get(key);
  // Keep the worker's memory bounded: dispose a different heavyweight model
  // before loading vision or speech. The smaller text model may stay resident.
  if(kind!=='text'){
    for(const [k,p] of pipelines){
      if(!k.startsWith('text|')&&k!==key){await p.dispose?.();pipelines.delete(k);}
    }
  }
  const devices=preferred==='webgpu'&&self.navigator?.gpu?['webgpu','wasm']:['wasm'];
  let last;
  for(const device of devices){
    try{
      report(id,{message:'Loading '+model.label+' ('+device+')'});
      const p=await loadPinnedPipeline(transformers,kind,model,{device,loadJson:(spec,file)=>{report(id,{message:model.label+' · '+file});return readPinnedBrowserJson(spec,file,{cacheName:env.cacheKey});},progress_callback:x=>{
        if(x?.status==='progress'){const size=Number.isFinite(x.loaded)&&Number.isFinite(x.total)&&x.total>0?' · '+Math.round(x.loaded/1048576)+' / '+Math.round(x.total/1048576)+' MB':'';report(id,{message:model.label+' · '+String(x.file||'').split('/').pop()+size,progress:Math.round(Number(x.progress)||0)});}
      }});
      pipelines.set(key,p);
      report(id,{message:model.label+' ready ('+device+')'});
      return p;
    }catch(e){last=e;report(id,{message:device+' unavailable: '+String(e.message||e).slice(0,200)});}
  }
  throw last||Error('Local model could not start');
}
self.onmessage=async({data:m})=>{
  const id=m?.id;
  if(!id)return;
  if(busy){self.postMessage({id,error:'Model worker is already busy'});return;}
  busy=true;
  try{
    if(m.action==='text'){
      if(!Array.isArray(m.texts)||!m.texts.length||m.texts.length>16||m.texts.some(x=>typeof x!=='string'||x.length>MODEL_TEXT_LIMIT))throw Error('Invalid text batch');
      const p=await load('text',m.device,id);
      const all=[];
      for(const text of m.texts){
        all.push(await embedWholeText(p,text,{onChunk:(done,total)=>report(id,{message:'Encoding full text locally',progress:Math.round(100*done/total)})}));
      }
      self.postMessage({id,result:all});
    }else if(m.action==='vision'){
      if(!(m.image instanceof Blob)||!Array.isArray(m.labels)||m.labels.length<2||m.labels.length>200||m.labels.some(x=>typeof x!=='string'||!x.trim()))throw Error('Invalid image or labels');
      const p=await load('vision',m.device,id);
      const image=await RawImage.fromBlob(m.image);
      const r=await p(image,m.labels,{hypothesis_template:'This is a photo or video about {}.'});
      self.postMessage({id,result:r.map(x=>({label:x.label,score:x.score}))});
    }else if(m.action==='speech'){
      if(!(m.audio instanceof Float32Array)||m.audio.length===0||m.audio.length>16000*300)throw Error('Invalid audio length');
      if(!hasAudibleSignal(m.audio)){self.postMessage({id,result:''});return;}
      const p=await load('speech',m.device,id);
      const r=await p(m.audio,{chunk_length_s:25,stride_length_s:5,task:'transcribe',return_timestamps:false});
      self.postMessage({id,result:String(r?.text||'').trim()});
    }else throw Error('Unsupported model action');
  }catch(e){self.postMessage({id,error:String(e.message||e)});}
  finally{busy=false;}
};

