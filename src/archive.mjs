import {zipSync,strToU8} from 'fflate';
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
