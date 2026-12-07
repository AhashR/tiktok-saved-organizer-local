import test from 'node:test';
import assert from 'node:assert/strict';
import {readPinnedBrowserJson} from '../src/browser-model-assets.mjs';
import {MODELS} from '../src/models.mjs';
const spec=MODELS.text,url='https://huggingface.co/'+spec.id+'/resolve/'+spec.revision+'/tokenizer.json';
const response=value=>new Response(JSON.stringify(value),{status:200});
test('pinned browser metadata uses exact cache URL without network',async()=>{
  const cacheStorage={open:async name=>{assert.equal(name,'fixture-cache');return {match:async key=>{assert.equal(key,url);return response({model:'cached'});}};}};
  assert.deepEqual(await readPinnedBrowserJson(spec,'tokenizer.json',{cacheStorage,cacheName:'fixture-cache',fetcher:async()=>assert.fail('network used')}),{model:'cached'});
});
test('invalid cache metadata is replaced only by valid public revision metadata',async()=>{
  let saved=null;
  const cacheStorage={open:async()=>({match:async()=>new Response('invalid'),put:async(key,r)=>{assert.equal(key,url);saved=await r.json();}})};
  const fetcher=async(key,options)=>{assert.equal(key,url);assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');return response({model:'fresh'});};
  assert.deepEqual(await readPinnedBrowserJson(spec,'tokenizer.json',{cacheStorage,fetcher}),{model:'fresh'});assert.deepEqual(saved,{model:'fresh'});
  await assert.rejects(readPinnedBrowserJson({...spec,revision:'main'},'tokenizer.json',{cacheStorage,fetcher}),/Invalid pinned metadata/);
  await assert.rejects(readPinnedBrowserJson(spec,'tokenizer.json',{cacheStorage,fetcher:async()=>response({})}),/Invalid pinned model metadata/);
});
