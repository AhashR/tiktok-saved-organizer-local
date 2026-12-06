import test from 'node:test';
import assert from 'node:assert/strict';
import {embedWholeText} from '../src/text-embedding.mjs';
import {isSourceAccessBlock,isSystemicModelError} from '../src/core.mjs';
function fake(){
  const seen=[];
  const tokenizer={encode:(s,opts={})=>[...(opts.add_special_tokens===false?[]:[-1]),...s.trim().split(/\s+/).filter(Boolean),...(opts.add_special_tokens===false?[]:[-2])],decode:ids=>ids.join(' ')};
  const model=Object.assign(async value=>{seen.push(value);return {data:[1,0]};},{tokenizer});
  return {model,seen};
}
test('short input preserves the original encoder path',async()=>{
  const {model,seen}=fake();
  assert.deepEqual(await embedWholeText(model,'query: short text'),[1,0]);
  assert.deepEqual(seen,['query: short text']);
});
test('long text consumes all tokens with a fresh query prefix and bounded windows',async()=>{
  const {model,seen}=fake(),words=Array.from({length:1100},(_,i)=>'word'+i),progress=[];
  assert.deepEqual(await embedWholeText(model,'query: '+words.join(' '),{onChunk:(a,b)=>progress.push([a,b])}),[1,0]);
  assert.ok(seen.length>2);
  assert.ok(seen.every(s=>s.startsWith('query: ')&&model.tokenizer.encode(s).length<=512));
  assert.deepEqual(seen.flatMap(s=>s.slice(7).split(' ')),words);
  assert.deepEqual(progress.at(-1),[1100,1100]);
});
test('access and systemic model failures are distinguished from ordinary unavailable content',()=>{
  for(const code of [401,403,429])assert.equal(isSourceAccessBlock(Error('Media HTTP '+code+' or unexpected origin')),true);
  assert.equal(isSourceAccessBlock('TikTok CAPTCHA requires manual verification'),true);
  assert.equal(isSourceAccessBlock('Verification timed out. Please close this window.'),true);
  assert.equal(isSourceAccessBlock('Video HTTP 404'),false);
  assert.equal(isSourceAccessBlock('Media is not on an allowed TikTok CDN'),false);
  assert.equal(isSystemicModelError('OCR operation timed out; source requires further review'),true);
  assert.equal(isSystemicModelError('Local model operation timed out. Resume to retry analysis.'),true);
  assert.equal(isSystemicModelError('Only the video cover was available, not frames.'),false);
});
