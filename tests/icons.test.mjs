import test from 'node:test';
import assert from 'node:assert/strict';
import {inflateSync} from 'node:zlib';
import {iconPNG} from '../scripts/icons.mjs';
test('store and toolbar icons are deterministic transparent PNGs with declared sizes',()=>{
  for(const size of [16,32,48,128]){
    const data=iconPNG(size);assert.deepEqual(data,iconPNG(size));assert.deepEqual([...data.subarray(0,8)],[137,80,78,71,13,10,26,10]);assert.equal(data.readUInt32BE(16),size);assert.equal(data.readUInt32BE(20),size);assert.equal(data[24],8);assert.equal(data[25],6);
    const idat=[];for(let p=8;p<data.length;){const length=data.readUInt32BE(p),type=data.toString('ascii',p+4,p+8);if(type==='IDAT')idat.push(data.subarray(p+8,p+8+length));p+=12+length;}
    const raw=inflateSync(Buffer.concat(idat));assert.equal(raw.length,size*(1+4*size));assert.equal(raw[4],0);const center=Math.floor(size/2);assert.equal(raw[center*(1+4*size)+1+4*center+3],255);
  }
});
