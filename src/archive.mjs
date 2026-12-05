import {unzipSync,zipSync,strFromU8,strToU8} from 'fflate';
import {parseFavoriteExport} from './core.mjs';

export function parseTikTokArchive(bytes){
  if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>50*1024*1024)throw Error('TikTok ZIP must be between 1 byte and 50 MB.');
  let entries=0,jsonFiles=0,expanded=0;
  const files=unzipSync(bytes,{filter:file=>{
    if(++entries>1000)throw Error('ZIP contains more than 1,000 entries.');
    if(!/\.json$/i.test(file.name))return false;
    if(++jsonFiles>100)throw Error('ZIP contains more than 100 JSON files.');
    if(!Number.isSafeInteger(file.originalSize)||file.originalSize<1||file.originalSize>60*1024*1024)throw Error('A JSON file exceeds the 60 MB safety limit.');
    expanded+=file.originalSize;
    if(expanded>80*1024*1024)throw Error('Expanded JSON content exceeds the 80 MB safety limit.');
    return true;
  }});
  const names=Object.keys(files);
  const matches=[];
  for(const name of names){
    const raw=files[name];
    let data;try{data=JSON.parse(strFromU8(raw));}catch{continue;}
    const result=parseFavoriteExport(data);
    if(result.matchedSection)matches.push({name,result});
  }
  if(!matches.length)throw Error('No official Favorite Videos section found in this ZIP.');
  if(matches.length!==1)throw Error('Multiple Favorite Videos exports found. Import one TikTok export at a time.');
  return {...matches[0].result,fileName:matches[0].name};
}
export function createEvidenceArchive(rows){
  if(!Array.isArray(rows)||!rows.length||rows.length>10)throw Error('Evidence export supports 1 to 10 posts.');
  const files={},manifest={schema:1,createdAt:new Date().toISOString(),count:rows.length,items:[]};
  let total=0;
  for(const row of rows){
    if(!/^\d{8,22}$/.test(row.id))throw Error('Invalid video ID in evidence pack.');
    const prefix='videos/'+row.id+'/',meta={id:row.id,creator:row.creator,description:row.description,mediaType:row.mediaType,photoCount:row.photoCount,checkedAt:row.checkedAt,sourceUrl:row.sourceUrl,captionHash:row.captionHash,captionLanguage:row.captionLanguage};
    manifest.items.push({id:row.id,creator:row.creator,mediaType:row.mediaType,description:row.description,captionHash:row.captionHash,captionLanguage:row.captionLanguage,slideHashes:(row.slides||[]).map(x=>x.sha256),coverHash:row.cover?.sha256||null,manualFrameHash:row.manualFrame?.sha256||null});
    files[prefix+'metadata.json']=strToU8(JSON.stringify(meta,null,2));
    if(row.captionText)files[prefix+'captions.txt']=strToU8(row.captionText);
    for(const slide of row.slides||[]){total+=slide.bytes.byteLength;files[prefix+'photos/'+slide.name]=slide.bytes;}
    if(row.cover){total+=row.cover.bytes.byteLength;files[prefix+'cover/'+row.cover.name]=row.cover.bytes;}
    if(row.manualFrame){total+=row.manualFrame.bytes.byteLength;files[prefix+row.manualFrame.name]=row.manualFrame.bytes;}
    if(total>100*1024*1024)throw Error('Evidence pack exceeds the 100 MB limit.');
  }
  files['manifest.json']=strToU8(JSON.stringify(manifest,null,2));
  return zipSync(files,{level:0});
}
