import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir,cp,readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {existsSync} from 'node:fs';
import {unzipSync,strFromU8} from 'fflate';
const root=resolve(import.meta.dirname,'..'),dist=join(root,'dist','extension'),models=process.argv.includes('--models'),local=join(root,'.local');
await mkdir(local,{recursive:true});
if(!existsSync(join(dist,'manifest.json')))throw Error('Run npm run build first.');
const testRoot=await mkdtemp(join(local,'browser-test-'));
let context;
try{
  const path=join(testRoot,'extension');await cp(dist,path,{recursive:true});
  // Isolated fixture manifest only: grant the optional model/media origins in
  // this synthetic test profile so permission dialogs do not interrupt tests.
  {
    const m=JSON.parse(await readFile(join(path,'manifest.json'),'utf8'));
    const granted=m.optional_host_permissions.filter(x=>x.includes('tiktokcdn')||x.includes('tiktokv.com')||x.includes('byteoversea')||x.includes('ibytedtos')||x.includes('muscdn')||(models&&(x.includes('huggingface.co')||x.includes('hf.co'))));
    m.host_permissions=[...m.host_permissions,...granted,'<all_urls>'];
    m.optional_host_permissions=m.optional_host_permissions.filter(x=>!m.host_permissions.includes(x));
    await writeFile(join(path,'manifest.json'),JSON.stringify(m));
  }
  context=await chromium.launchPersistentContext(join(testRoot,'profile'),{channel:'chromium',headless:true,args:['--disable-extensions-except='+path,'--load-extension='+path],acceptDownloads:true});
  let worker=context.serviceWorkers()[0];if(!worker)worker=await context.waitForEvent('serviceworker',{timeout:30000});
  const id=new URL(worker.url()).hostname;
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e.message)));
  page.on('console',m=>{if(m.type()==='error')console.log('browser console:',m.text().slice(0,400));});
  await page.goto('chrome-extension://'+id+'/dashboard.html');await page.getByRole('heading',{name:'Overview',exact:true}).waitFor();
  await page.locator('#account-input').fill('demo.user');await page.locator('#save-account').click();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@demo.user');
  const v1='1234567890123456789',v2='2234567890123456789',v3='3234567890123456789';
  const data={Activity:{'Favorite Videos':{FavoriteVideoList:[{Link:'https://www.tiktok.com/@demo/video/'+v1},{Link:'https://www.tiktok.com/@demo/photo/'+v2},{Link:'https://www.tiktok.com/@demo/photo/'+v3}]},'Watch History':[{Link:'https://www.tiktok.com/@demo/video/9999999999999999999'}]}};
  await page.locator('#favorite-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('3 favorites imported'));
  await page.locator('[data-page=library]').click();await page.waitForFunction(()=>document.querySelector('#library-count').textContent==='1–3 of 3');assert.equal(await page.locator('#library-rows article').count(),3);
  await page.locator('#library-search').fill('1234567890123456789');assert.equal(await page.locator('#library-rows article').count(),1);
  await page.locator('[data-page=settings]').click();await page.locator('#setting-vision').uncheck();await page.locator('#save-settings').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Settings saved'));
  const [backup]=await Promise.all([page.waitForEvent('download'),page.locator('#export-backup').click()]);assert.match(backup.suggestedFilename(),/organizer-backup-demo.user.json/);
  const localJson=JSON.parse(await readFile(await backup.path(),'utf8'));assert.equal(localJson.account,'demo.user');assert.equal(localJson.records.filter(x=>x.kind==='video').length,3);
  await page.reload();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@demo.user');await page.locator('[data-page=settings]').click();assert.equal(await page.locator('#setting-vision').isChecked(),false);
  const legacy={version:1,categories:['Programming','Cooking'],videos:{
    [v1]:{id:v1,url:'https://www.tiktok.com/@demo/video/'+v1,description:'Old Python tutorial',collection:'Programming',status:'classified',confidence:.98,classificationHistory:[{status:'classified'}]},
    [v2]:{id:v2,url:'https://www.tiktok.com/@demo/photo/'+v2,description:'Old carousel',collection:'Cooking',status:'needs_review',confidence:.6}
  }};
  const exclusions={schema:'user-approved-scope-exclusions-v1',originalCount:2,activeCount:1,excludedCount:1,records:[{id:v2,url:'https://www.tiktok.com/@demo/photo/'+v2,disposition:'excluded_by_user_unavailable',nativeEvidence:{status:10231}}]};
  const photoPlan={schemaVersion:1,scope:'exact-native-photo-review-v1',expectedTotal:1,expectedSeedCount:2173,rows:[{id:v3,url:'https://www.tiktok.com/@demo/photo/'+v3,imageCount:2,reviewerApproved:true,fullCarouselReviewed:true,confidence:.95,reason:'historical review'}]};
  const journal={version:1,operations:{oldop:{id:'oldop',ids:[v2],collection:'Cooking',status:'uncertain',beforeCount:0,afterCount:1}},videos:{[v2]:{collection:'Cooking'}},exceptions:{},currentNativeMembershipAudit:{complete:false}};
  await page.locator('#migration-files').setInputFiles([
    {name:'videos.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(legacy))},
    {name:'user-approved-scope-exclusions.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(exclusions))},
    {name:'photo-review-plan.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(photoPlan))},
    {name:'writeback-verified.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(journal))}
  ]);
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Migration complete'));
  await page.locator('[data-page=overview]').click();await page.waitForFunction(()=>document.querySelector('#migration-status').textContent.includes('1 scope exclusions'));
  assert.match(await page.locator('#migration-status').textContent(),/1 historical photo decisions/);
  await page.locator('[data-page=library]').click();await page.locator('#library-filter').selectOption('excluded');await page.waitForFunction(()=>document.querySelector('#library-rows article')!==null);assert.equal(await page.locator('#library-rows article').count(),1);
  await page.locator('[data-page=settings]').click();
  // Synthetic first-party site fixture. No live TikTok traffic or account data.
  const c1='3334567890123456789',c2='4444567890123456789',imageUrl='https://p16.tiktokcdn.com/test-slide.jpg';
  const nav='<a data-e2e="profile-icon" href="/@demo.user">Profile</a>';
  const listApi='/api/user/collection_list/?cursor=0';
  await context.route('https://www.tiktok.com/**',async route=>{
    const u=new URL(route.request().url()),p=u.pathname;
    const reply=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if(p==='/api/user/collection_list/')return reply(u.searchParams.get('cursor')==='0'?{status_code:0,total:2,collectionList:[{collectionId:c1,name:'Programming',total:1}],hasMore:true,cursor:'1'}:{status_code:0,total:2,collectionList:[{collectionId:c2,name:'Cooking',total:1}],hasMore:false,cursor:'2'});
    if(p==='/api/collection/item_list/'){const id=u.searchParams.get('collectionId');return reply({status_code:0,itemList:[{id:id===c1?v1:v3}],hasMore:false});}
    if(p==='/api/collection/detail/'){const id=u.searchParams.get('collectionId');return reply({status_code:0,collectionInfo:{collectionId:id,name:id===c1?'Programming':'Cooking',total:1}});}
    let body=nav;
    if(p==='/@demo.user')body+='<button>Collections 2</button><main><a href="/@demo.user/collection/Programming-'+c1+'">Programming 1 videos</a><a href="/@demo.user/collection/Cooking-'+c2+'">Cooking 1 videos</a><div data-e2e="favorite-item-list"><a href="/@demo/video/'+v1+'">Tutorial</a></div></main><script>fetch('+JSON.stringify(listApi)+')</script>';
    else if(p.includes('/collection/')){const m=p.match(/\/collection\/(.+)-(\d+)/),slug=m?.[1]||'Programming',cid=m?.[2]||c1;body+='<h1>'+slug+'</h1><h2>Created by demo.user</h2><script>fetch("/api/collection/item_list/?collectionId='+cid+'&cursor=0")</script>';}
    else if(p.startsWith('/@_/video/')||p.startsWith('/@demo.user/video/')){
      const vid=p.split('/').pop(),item=vid===v3?{id:v3,author:{uniqueId:'demo'},desc:'Photo carousel fixture',imagePost:{images:[{imageURL:{urlList:[imageUrl]}}]}}:vid===v2?{id:v2,author:{uniqueId:'demo'},desc:'Excluded photo fixture',imagePost:{images:[{imageURL:{urlList:[imageUrl]}}]}}:{id:v1,author:{uniqueId:'demo'},desc:'Python programming fixture',video:{}};
      body+='<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">'+JSON.stringify({__DEFAULT_SCOPE__:{'webapp.video-detail':{statusCode:0,itemInfo:{itemStruct:item}}}})+'</script>';
    }
    return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>'+body+'</body></html>'});
  });
  await context.route('https://p16.tiktokcdn.com/**',route=>route.fulfill({status:200,contentType:'image/jpeg',body:Buffer.from([0xff,0xd8,0xff,0xd9])}));
  const tt=await context.newPage();await tt.goto('https://www.tiktok.com/@demo.user');await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  async function send(action,account='demo.user',args={}){return page.evaluate(async({action,account,args})=>{const [tab]=await chrome.tabs.query({url:'https://www.tiktok.com/*'});return chrome.tabs.sendMessage(tab.id,{app:'tiktok-organizer-local-v1',action,account,...args});},{action,account,args});}
  const inv=await send('inventory');assert.equal(inv.ok,true,JSON.stringify(inv));assert.equal(inv.data.complete,true,JSON.stringify(inv));assert.equal(inv.data.api.length,2);
  assert.equal((await send('favorites')).data.videos[0].id,v1);
  assert.equal((await send('favorites','wrong.user')).ok,false);
  const ev=await send('evidence','demo.user',{id:v1});assert.equal(ev.ok,true,JSON.stringify(ev));assert.equal(ev.data.description,'Python programming fixture');
  const photo=await send('evidence','demo.user',{id:v3});assert.equal(photo.ok,true,JSON.stringify(photo));assert.equal(photo.data.mediaType,'photo');assert.equal(photo.data.photoCount,1);
  await tt.goto('https://www.tiktok.com/@demo.user/collection/Programming-'+c1);await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/collection/item_list/')));
  const members=await send('members','demo.user',{collectionId:c1});assert.equal(members.ok,true,JSON.stringify(members));assert.deepEqual(members.data.ids,[v1]);assert.equal((await send('members','demo.user',{collectionId:c2})).ok,false);
  await tt.goto('https://www.tiktok.com/@demo.user');await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  await page.locator('[data-page=overview]').click();await page.locator('#refresh-tabs').click();await page.locator('#sync-collections').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Inventory consistent'));
  await page.locator('[data-page=collections]').click();await page.locator('#audit-all-collections').click();await page.locator('#busy-panel').waitFor({state:'hidden',timeout:60000});
  const auditNotice=await page.locator('#notice').textContent();if(!auditNotice.includes('Read-only audit complete'))throw Error('Collection audit failed: '+auditNotice);
  const audit=JSON.parse(await page.locator('#membership-audit-status').textContent());assert.equal(audit.collectionsAudited,2);assert.equal(audit.totalMemberships,2);assert.equal(audit.uniqueVideoIds,2);assert.equal(audit.duplicateMemberships,0);assert.equal(audit.complete,true);
  const [auditDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#export-membership-audit').click()]);const auditFile=JSON.parse(await readFile(await auditDownload.path(),'utf8'));assert.equal(auditFile.summary.complete,true);
  await tt.goto('https://www.tiktok.com/@demo.user/video/'+v3);
  const popup=await context.newPage();await popup.goto('chrome-extension://'+id+'/popup.html');
  const pageContext=await popup.evaluate(async()=>{
    const [tab]=await chrome.tabs.query({url:'https://www.tiktok.com/*'});
    return chrome.tabs.sendMessage(tab.id,{app:'tiktok-organizer-local-v1',action:'pageContext'});
  });
  assert.equal(pageContext.data.owner,'demo.user');assert.equal(pageContext.data.post.id,v3);
  await tt.bringToFront();
  const activeInfo=await popup.evaluate(async()=>{const [t]=await chrome.tabs.query({active:true,lastFocusedWindow:true});return {url:t?.url,windowId:t?.windowId};});
  console.log('POPUP_ACTIVE_TAB '+JSON.stringify(activeInfo));
  await popup.evaluate(()=>{const b=document.querySelector('#capture-frame');b.disabled=false;b.click();});
  await popup.waitForFunction(()=>document.querySelector('#status').textContent.includes('Frame saved locally'),null,{timeout:30000}).catch(async e=>{throw Error('Popup frame capture failed: '+await popup.locator('#status').textContent()+' · '+await popup.locator('#context').textContent()+' · '+JSON.stringify(activeInfo));});
  const savedFrame=await popup.evaluate(async id=>{
    const {get}=await import(chrome.runtime.getURL('db.mjs'));const v=await get('demo.user','video',id);
    return {hash:v.manualFrame?.sha256,size:v.manualFrame?.blob?.size,status:v.status};
  },v3);
  assert.equal(savedFrame.hash.length,64);assert.ok(savedFrame.size>1000);assert.equal(savedFrame.status,'queued');await popup.close();
  await page.locator('[data-page=settings]').click();await page.locator('#native-evidence-ids').fill(v3);
  const [evidenceDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#export-native-evidence').click()]);const evidenceFiles=unzipSync(new Uint8Array(await readFile(await evidenceDownload.path())));
  assert.ok(evidenceFiles['videos/'+v3+'/photos/slide-01.jpg']);assert.ok(evidenceFiles['videos/'+v3+'/manual-frame.jpg']);assert.equal(strFromU8(evidenceFiles['videos/'+v3+'/captions.txt']||new Uint8Array()),'');
  await tt.close();await context.unrouteAll();console.log('PASS native read adapter fixture: collection pagination, exact evidence, complete all-collection audit, migration and native photo evidence export. No TikTok write actions.');
  await page.locator('[data-page=overview]').click();await page.locator('#account-input').fill('another.user');await page.locator('#save-account').click();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@another.user');await page.waitForFunction(()=>document.querySelector('#metrics .metric strong').textContent==='0');
  const restore={schema:1,account:'another.user',records:[
    {account:'another.user',kind:'video',id:v1,url:'https://www.tiktok.com/@demo/video/'+v1,description:'Restored historical suggestion',favorite:true,authentic:true,confirmed:true,status:'suggested',prediction:{confidence:.99,automaticEligible:true}},
    {account:'another.user',kind:'collection',id:c1,name:'Imported collection',description:'Historical profile',verified:true}
  ]};
  await page.locator('#backup-file').setInputFiles({name:'review-only-backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(restore))});
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Backup imported conservatively'));
  const restored=await page.evaluate(async id=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return {video:await get('another.user','video',id),collection:await get('another.user','collection','3334567890123456789')};},v1);
  assert.equal(restored.video.favorite,false);assert.equal(restored.video.authentic,false);assert.equal(restored.video.confirmed,false);assert.equal(restored.video.status,'review');assert.equal(restored.video.prediction,undefined);
  assert.equal(restored.collection.verified,false);assert.equal(restored.collection.name,'Imported collection');
  await page.waitForFunction(()=>document.querySelector('#metrics .metric strong').textContent==='1');
  if(errors.length)throw Error(errors.join('\n'));
  console.log('PASS browser: installation context, navigation, official JSON import, search, persistence, export, settings, account isolation.');
  if(models){
    const net=[];
    context.on('request',r=>{if(r.url().startsWith('http'))net.push({method:r.method(),url:new URL(r.url()).origin+new URL(r.url()).pathname});});
    const result=await page.evaluate(async()=>{
      const {LocalModels}=await import(chrome.runtime.getURL('model-client.mjs'));
      const m=new LocalModels(p=>console.log('MODEL',p.message,p.progress??''),'wasm'),out={};
      const canvas=document.createElement('canvas');canvas.width=640;canvas.height=200;
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,640,200);ctx.fillStyle='#000';ctx.font='bold 54px Arial';ctx.fillText('LOCAL OCR TEST',30,110);
      const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
      try{
        for(const [name,fn] of [
          ['ocr',()=>m.ocr(blob)],
          ['text',async()=>{const a=await m.text('Python programming tutorial'),b=await m.text('Python programming guide','passage');return {dimensions:a.length,finite:a.every(Number.isFinite),similarity:a.reduce((s,x,i)=>s+x*b[i],0)};}],
          ['vision',()=>m.vision(blob,['text on a white page','a dog outdoors'])],
          ['speech',()=>m.speech(new Float32Array(16000))]
        ]){try{out[name]={ok:true,value:await fn()};}catch(e){out[name]={ok:false,error:String(e.message||e)};}}
        return out;
      }finally{m.stop();}
    });
    console.log('MODEL_RESULTS '+JSON.stringify(result));console.log('NETWORK '+JSON.stringify({requests:net.length,nonGet:net.filter(x=>!['GET','HEAD'].includes(x.method)),origins:[...new Set(net.map(x=>new URL(x.url).origin))]}));
    assert.ok(Object.values(result).every(x=>x.ok),JSON.stringify(result));
    assert.match(result.ocr.value,/LOCAL OCR TEST/i);assert.equal(result.text.value.finite,true);assert.ok(result.text.value.dimensions>0);assert.equal(result.vision.value.length,2);assert.equal(result.speech.value,'','Near-silent audio must not be sent to Whisper or turned into a transcript.');
    assert.equal(net.some(x=>!['GET','HEAD'].includes(x.method)),false);
    console.log('PASS all four model smoke tests (not an accuracy benchmark).');
  }
}finally{await context?.close();await rm(testRoot,{recursive:true,force:true});}
