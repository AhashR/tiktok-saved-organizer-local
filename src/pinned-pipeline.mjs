// Transformers.js v4's convenience pipeline discovers files separately from
// from_pretrained options. Offline/revision-specific caches can consequently
// produce a pipeline without the tokenizer or processor it needs.
async function publicModelJson(spec,file){
  const url='https://huggingface.co/'+spec.id+'/resolve/'+spec.revision+'/'+file;
  const r=await fetch(url,{credentials:'omit',cache:'force-cache',referrerPolicy:'no-referrer'});
  if(!r.ok)throw Error('Pinned model metadata HTTP '+r.status);
  return r.json();
}
export async function loadPinnedPipeline(runtime,kind,spec,{loadJson=publicModelJson,...options}={}){
  if(!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(spec?.id||'')||!/^[a-f0-9]{40}$/.test(spec.revision||''))throw Error('A pinned model revision is required');
  const task={text:'feature-extraction',vision:'zero-shot-image-classification',speech:'automatic-speech-recognition'}[kind];
  if(!task||spec.task!==task)throw Error('Unsupported pinned model task');
  const opts={...options,revision:spec.revision,dtype:spec.dtype};
  let model;
  try{
    // Load these exact files instead of discovery against the unpinned main
    // revision. AutoTokenizer itself uses that discovery in v4.3.2.
    const config=await loadJson(spec,'tokenizer_config.json');
    const tokenizerJSON=await loadJson(spec,'tokenizer.json');
    const Tokenizer=kind==='text'?runtime.XLMRobertaTokenizer:kind==='vision'?runtime.CLIPTokenizer:runtime.WhisperTokenizer;
    if(typeof Tokenizer!=='function'||!config||!tokenizerJSON)throw Error('Pinned tokenizer assets are unavailable');
    const tokenizer=new Tokenizer(tokenizerJSON,config);
    if(typeof tokenizer!=='function'||typeof tokenizer.encode!=='function')throw Error('Pinned tokenizer is unavailable');
    let processor=null;
    if(kind!=='text'){
      const pre=await loadJson(spec,'preprocessor_config.json');
      if(!pre)throw Error('Pinned processor config is unavailable');
      const components=kind==='vision'?{image_processor:new runtime.CLIPImageProcessor(pre)}:{feature_extractor:new runtime.WhisperFeatureExtractor(pre)};
      processor=new runtime.Processor({},components,null);
    }
    if(kind!=='text'&&typeof processor!=='function')throw Error('Pinned processor is unavailable');
    const Model=kind==='speech'?runtime.AutoModelForSpeechSeq2Seq:runtime.AutoModel;
    model=await Model.from_pretrained(spec.id,opts);
    const Pipeline=kind==='text'?runtime.FeatureExtractionPipeline:kind==='vision'?runtime.ZeroShotImageClassificationPipeline:runtime.AutomaticSpeechRecognitionPipeline;
    return new Pipeline({task,model,tokenizer,processor});
  }catch(error){
    await model?.dispose?.();
    throw Error('Local model initialization failed ('+kind+'): '+String(error?.message||error),{cause:error});
  }
}
