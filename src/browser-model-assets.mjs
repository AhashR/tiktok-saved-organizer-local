// Read the same revision-specific URL used by the Transformers browser cache.
// Metadata requests contain only public model coordinates, never post content.
export async function readPinnedBrowserJson(spec,file,{cacheStorage=globalThis.caches,cacheName='transformers-cache',fetcher=globalThis.fetch}={}){
  if(!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(spec?.id||'')||!/^[a-f0-9]{40}$/.test(spec?.revision||'')||!['tokenizer.json','tokenizer_config.json','preprocessor_config.json'].includes(file))throw Error('Invalid pinned metadata coordinates');
  const url='https://huggingface.co/'+spec.id+'/resolve/'+spec.revision+'/'+file;
  const decode=async response=>{if(!response?.ok)throw Error('Pinned model metadata HTTP '+(response?.status??'unknown'));const value=await response.json();if(!value||typeof value!=='object'||Array.isArray(value)||!Object.keys(value).length)throw Error('Invalid pinned model metadata');return value;};
  let cache=null;
  try{cache=await cacheStorage?.open(cacheName);}catch{/* CacheStorage may be unavailable; fetch remains possible. */}
  if(cache){try{const cached=await cache.match(url);if(cached)return await decode(cached);}catch{/* A corrupt or inaccessible entry is not accepted. */}}
  const response=await fetcher(url,{credentials:'omit',cache:'force-cache',referrerPolicy:'no-referrer'});
  const value=await decode(response.clone());
  if(cache){try{await cache.put(url,response);}catch{/* Storage quota must not prevent a valid local inference. */}}
  return value;
}
