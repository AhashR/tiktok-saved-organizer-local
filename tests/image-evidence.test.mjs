import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizedOcrText,analyzeImages} from '../src/image-evidence.mjs';
import {OCR_TEXT_LIMIT} from '../src/core.mjs';
const profiles=[{id:'a',name:'A'},{id:'b',name:'B'}],settings={ocr:true,vision:true};
const vision=async(_,labels)=>labels.map(label=>({label,score:.5}));
test('individual image OCR reaches the aggregate guard without silent truncation',async()=>{
  const raw='x'.repeat(8500);
  assert.equal(recognizedOcrText({data:{text:raw}}),raw);
  const r=await analyzeImages([{}],profiles,settings,{ocr:async()=>raw,vision});
  assert.equal(r.ocr.text.length,8500);assert.equal(r.ocr.complete,true);
  const overflow=await analyzeImages([{}],profiles,settings,{ocr:async()=>'x'.repeat(OCR_TEXT_LIMIT+1),vision});
  assert.equal(overflow.ocr.complete,false);assert.equal(overflow.ocr.sourceChars,OCR_TEXT_LIMIT+1);
});
test('incomplete or duplicated vision labels cannot contaminate the valid image average',async()=>{
  const warnings=[];
  const r=await analyzeImages([1,2],profiles,settings,{ocr:async()=>'',vision:async(i)=>i===1?[{label:'A',score:1},{label:'A',score:1}]:[{label:'A',score:.4},{label:'B',score:.6}]},{warn:e=>warnings.push(e.message)});
  assert.deepEqual(r.completed,[false,true]);assert.deepEqual(r.visual,{a:.4,b:.6});assert.equal(warnings.length,1);
});
test('systemic OCR failure stops before another image or modality runs',async()=>{
  let calls=0;
  await assert.rejects(analyzeImages([1,2],profiles,settings,{ocr:async()=>{throw Error('OCR operation timed out');},vision:async()=>{calls++;return []}}),/timed out/);
  assert.equal(calls,0);
});
