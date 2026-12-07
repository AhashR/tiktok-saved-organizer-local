// The pinned E5 encoder accepts at most 512 tokens. Do not silently truncate
// long transcripts/OCR or mistake a first-window embedding for full evidence.
export async function embedWholeText(model,text,{maxTokens=512,onChunk=()=>{}}={}){
  if(typeof text!=='string'||!Number.isSafeInteger(maxTokens)||maxTokens<64)throw Error('Invalid embedding input');
  const tok=model.tokenizer,prefix=text.startsWith('passage: ')?'passage: ':text.startsWith('query: ')?'query: ':'';
  if(typeof tok?.encode!=='function'||typeof tok?.decode!=='function')throw Error('Local model initialization failed: tokenizer unavailable');
  const body=text.slice(prefix.length),tokens=tok.encode(body,{add_special_tokens:false});
  const run=async value=>{
    const r=await model(value,{pooling:'mean',normalize:true}),v=Array.from(r.data);
    if(!v.length||v.some(x=>!Number.isFinite(x)))throw Error('Invalid local embedding');
    return v;
  };
  if(tok.encode(text).length<=maxTokens)return run(text);
  let sum=null,total=0;
  for(let start=0;start<tokens.length;){
    let end=Math.min(start+maxTokens-48,tokens.length),piece;
    for(;;){
      piece=prefix+tok.decode(tokens.slice(start,end),{skip_special_tokens:false});
      if(tok.encode(piece).length<=maxTokens)break;
      end-=Math.min(16,end-start-1);
      if(end<=start+1)throw Error('A token block cannot fit the encoder');
    }
    const v=await run(piece),weight=end-start;
    if(!sum)sum=new Float64Array(v.length);
    if(sum.length!==v.length)throw Error('Inconsistent embedding dimensions');
    for(let i=0;i<v.length;i++)sum[i]+=v[i]*weight;
    total+=weight;start=end;onChunk(total,tokens.length);
  }
  const norm=Math.hypot(...(sum||[]));
  if(!norm||!Number.isFinite(norm)||total!==tokens.length)throw Error('Incomplete long-text embedding');
  return Array.from(sum,x=>x/norm);
}
