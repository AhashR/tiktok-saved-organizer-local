import {deflateSync} from 'node:zlib';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const crc32=b=>{let c=0xffffffff;for(const x of b){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
function chunk(name,data){const type=Buffer.from(name),length=Buffer.alloc(4),crc=Buffer.alloc(4);length.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([length,type,data,crc]);}
const distance=(x,y,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);};
function pixel(x,y){
  const dx=Math.max(Math.abs(x-.5)-.30,0),dy=Math.max(Math.abs(y-.5)-.30,0);
  if(Math.hypot(dx,dy)>.145)return [0,0,0,0];
  const bookmark=x>=.31&&x<=.69&&y>=.23&&y<=.77-(.19-Math.abs(x-.5))*.66;
  if(bookmark){if(Math.min(distance(x,y,[.39,.46],[.47,.54]),distance(x,y,[.47,.54],[.61,.39]))<.028)return [21,59,46,255];return [223,245,230,255];}
  return [23,105,78,255];
}
export function iconPNG(size){
  const row=1+size*4,raw=Buffer.alloc(row*size),samples=4;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    let a=0,r=0,g=0,b=0;for(let sy=0;sy<samples;sy++)for(let sx=0;sx<samples;sx++){const p=pixel((x+(sx+.5)/samples)/size,(y+(sy+.5)/samples)/size);a+=p[3];r+=p[0]*p[3];g+=p[1]*p[3];b+=p[2]*p[3];}
    const o=y*row+1+x*4;if(a){raw[o]=Math.round(r/a);raw[o+1]=Math.round(g/a);raw[o+2]=Math.round(b/a);raw[o+3]=Math.round(a/(samples*samples));}
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export async function writeIcons(out){const dir=join(out,'icons');await mkdir(dir,{recursive:true});for(const size of [16,32,48,128])await writeFile(join(dir,'icon-'+size+'.png'),iconPNG(size));}
