import test from 'node:test';
import assert from 'node:assert/strict';
import {loadPinnedPipeline} from '../src/pinned-pipeline.mjs';
import {MODELS} from '../src/models.mjs';
test('explicit pinned components bypass implicit repository discovery',async()=>{
  const calls=[];
  class Tokenizer{constructor(json,config){assert.equal(json.model,'exact');assert.equal(config.model_max_length,512);const f=()=>{};f.encode=()=>[];return f;}}
  class Pipeline{constructor(parts){Object.assign(this,parts);}}
  const model={dispose:async()=>{}};
  const runtime={XLMRobertaTokenizer:Tokenizer,AutoModel:{from_pretrained:async(id,options)=>{calls.push([id,options.revision,options.local_files_only]);return model;}},FeatureExtractionPipeline:Pipeline};
  const result=await loadPinnedPipeline(runtime,'text',MODELS.text,{local_files_only:true,loadJson:async(spec,file)=>{calls.push([spec.id,spec.revision,file]);return file==='tokenizer_config.json'?{model_max_length:512}:{model:'exact'};}});
  assert.equal(result.model,model);assert.equal(typeof result.tokenizer.encode,'function');
  assert.deepEqual(calls,[[MODELS.text.id,MODELS.text.revision,'tokenizer_config.json'],[MODELS.text.id,MODELS.text.revision,'tokenizer.json'],[MODELS.text.id,MODELS.text.revision,true]]);
});
test('missing pinned metadata fails closed before model inference',async()=>{
  await assert.rejects(loadPinnedPipeline({},'vision',MODELS.vision,{loadJson:async()=>{throw Error('cache miss');}}),/Local model initialization failed.*cache miss/);
  await assert.rejects(loadPinnedPipeline({},'text',{...MODELS.text,revision:'main'}),/pinned model revision/);
});
