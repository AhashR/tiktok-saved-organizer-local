import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir,cp,readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {unzipSync,strFromU8} from 'fflate';
const root=resolve(import.meta.dirname,'..'),dist=join(root,'dist',process.env.ORGANIZER_STAGE==='1'?'extension-staging':'extension'),models=process.argv.includes('--models'),screenshots=process.argv.includes('--screenshots'),local=join(root,'.local'),proofDir=join(local,'browser-test-proof');
const arg=name=>process.argv.find(x=>x.startsWith(name+'='))?.slice(name.length+1),speechFile=arg('--speech-file'),speechSha=arg('--speech-sha256');
if((speechFile||speechSha)&&(!models||!speechFile||!speechSha||!/^[a-f0-9]{64}$/.test(speechSha)))throw Error('Real speech testing requires --models, --speech-file=<local audio> and --speech-sha256=<SHA-256>.');
let speechBytes=null;
if(speechFile){const b=await readFile(resolve(speechFile));if(!b.length||b.length>20*1024*1024||createHash('sha256').update(b).digest('hex')!==speechSha)throw Error('Speech fixture bytes or SHA-256 do not match.');speechBytes=Array.from(b);}
await mkdir(local,{recursive:true});
if(screenshots)await mkdir(proofDir,{recursive:true});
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
  const v1='1234567890123456789',v2='2234567890123456789',v3='3234567890123456789',v4='4234567890123456789',v5='5234567890123456789',v6='6234567890123456789';
  await page.evaluate(async rows=>{const {mergeVideos}=await import(chrome.runtime.getURL('db.mjs'));await mergeVideos('demo.user',rows);},[
    {id:v1,url:'https://www.tiktok.com/@demo/video/'+v1,description:'Seeded existing video',favorite:false,source:'legacy-import',status:'review',legacySuggestion:'Programming'},
    {id:v2,url:'https://www.tiktok.com/@demo/photo/'+v2,description:'Seeded carousel',favorite:false,source:'legacy-import',status:'review'},
    {id:v3,url:'https://www.tiktok.com/@demo/photo/'+v3,description:'Seeded photo post',favorite:false,source:'legacy-import',status:'review'}
  ]);
  await page.reload();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@demo.user');
  await page.locator('[data-page=library]').click();await page.waitForFunction(()=>document.querySelector('#library-count').textContent==='1–3 of 3');assert.equal(await page.locator('#library-rows article').count(),3);
  await page.locator('#library-search').fill('1234567890123456789');assert.equal(await page.locator('#library-rows article').count(),1);
  await page.locator('[data-page=settings]').click();await page.locator('#setting-vision').uncheck();await page.locator('#save-settings').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Settings saved'));
  const [backup]=await Promise.all([page.waitForEvent('download'),page.locator('#export-backup').click()]);assert.match(backup.suggestedFilename(),/organizer-backup-demo.user.json/);
  const localJson=JSON.parse(await readFile(await backup.path(),'utf8'));assert.equal(localJson.account,'demo.user');assert.equal(localJson.records.filter(x=>x.kind==='video').length,3);
  const archiveProof=await page.evaluate(async({v1,v2})=>{
    const {get,list,importArchiveAnalysis}=await import(chrome.runtime.getURL('db.mjs'));const {sha256}=await import(chrome.runtime.getURL('core.mjs'));
    const original=await get('demo.user','video',v1),h='a'.repeat(64),row={videoId:v1,manifestSha256:h,rowSha256:h,resultSha256:h,checkedAt:'2026-01-01T00:00:00Z',coverage:'archived-caption-track-only',slideHashes:[],subtitleSha256:h,ranking:[{collectionId:'3334567890123456789',score:.8}],targetCollectionIds:['3334567890123456789'],model:'fixture',authentic:true,confirmed:true,confidence:1,authorizesWrites:true};
    const pack=async rows=>({schema:'historical-archive-analysis-v1',account:'demo.user',rows,rowsSha256:await sha256(JSON.stringify(rows))});
    const first=await importArchiveAnalysis('demo.user',await pack([row,{...row,videoId:'9999999999999999999'}]));const repeat=await importArchiveAnalysis('demo.user',await pack([row]));
    let conflict=false;try{await importArchiveAnalysis('demo.user',await pack([{...row,videoId:v2},{...row,model:'different'}]));}catch(e){conflict=/Conflicting/.test(e.message);}
    const stored=await list('demo.user','archiveAnalysis'),after=await get('demo.user','video',v1);
    return {first,repeat,conflict,stored,unchanged:JSON.stringify(original)===JSON.stringify(after)};
  },{v1,v2});
  assert.deepEqual(archiveProof.first,{added:1,existing:0,unknown:1});assert.deepEqual(archiveProof.repeat,{added:0,existing:1,unknown:0});assert.equal(archiveProof.conflict,true);assert.equal(archiveProof.stored.length,1);assert.equal(archiveProof.stored[0].authentic,false);assert.equal(archiveProof.stored[0].authorizesWrites,false);assert.equal(archiveProof.stored[0].confidence,null);assert.equal(archiveProof.unchanged,true);console.log('PASS historical archive import is account-scoped, idempotent, conflict-safe and cannot overwrite current evidence.');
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
  const recoveredId='7999999999999999998',unavailableId='7999999999999999997';let recoveryFixture=false,reloadChallengeFixture=false;
  const favoritePages=[
    [{id:v1,type:'video',description:'Python tutorial'},{id:v2,type:'photo',description:'Photo carousel'}],
    [{id:v2,type:'photo',description:'Photo carousel duplicate'},{id:v3,type:'photo',description:'Design inspiration'}],
    [{id:v4,type:'video',description:'Cooking tutorial'},{id:v5,type:'video',description:'Travel clip'}],
    [{id:v5,type:'video',description:'Travel clip duplicate'},{id:v6,type:'photo',description:'Product inspiration'}]
  ];
  const favoritesGrid='<div data-e2e="favorite-item-list" style="height:240px;overflow-y:auto;border:1px solid #ddd"></div>';
  const favoritesScript=`<script>(()=>{const pages=${JSON.stringify(favoritePages)};const grid=document.querySelector('[data-e2e="favorite-item-list"]');let page=0,pending=false;const render=()=>{grid.replaceChildren();for(const item of pages[page]){const a=document.createElement('a');a.href='/@demo/'+item.type+'/'+item.id;a.textContent=item.description;a.setAttribute('aria-label',item.description);a.style.display='block';a.style.height='150px';grid.append(a);}};grid.addEventListener('scroll',()=>{if(page>=pages.length-1||pending||grid.scrollTop+grid.clientHeight<grid.scrollHeight-4)return;const next=page+1;if(next===pages.length-1){pending=true;setTimeout(()=>{page=next;render();grid.scrollTop=0;pending=false;},3200);}else{page=next;render();grid.scrollTop=0;}});render();})();</script>`;
  await context.route('https://www.tiktok.com/**',async route=>{
    const u=new URL(route.request().url()),p=u.pathname;
    const reply=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if(p==='/api/user/collection_list/')return reply(u.searchParams.get('cursor')==='0'?{status_code:0,total:2,collectionList:[{collectionId:c1,name:'Programming',total:1}],hasMore:true,cursor:'1'}:{status_code:0,total:2,collectionList:[{collectionId:c2,name:'Cooking',total:1}],hasMore:false,cursor:'2'});
    if(p==='/api/collection/item_list/'){const id=u.searchParams.get('collectionId');return reply({status_code:0,itemList:id===c1&&recoveryFixture?[{id:v1},{id:recoveredId}]:[{id:id===c1?v1:v3}],hasMore:false});}
    if(p==='/api/collection/detail/'){const id=u.searchParams.get('collectionId');return reply({status_code:0,collectionInfo:{collectionId:id,name:id===c1?'Programming':'Cooking',total:1}});}
    if(p==='/@demo/video/'+unavailableId)return route.fulfill({status:410,body:'Unavailable'});
    let body=p==='/login'?'':nav;
    if(p==='/@demo.user')body+='<div><button data-e2e="sub-tab-posts">Posts 6</button><button data-e2e="sub-tab-collections">Collections 2</button></div><main><a href="/@demo.user/collection/Programming-'+c1+'">Programming 1 videos</a><a href="/@demo.user/collection/Cooking-'+c2+'">Cooking 1 videos</a>'+favoritesGrid+favoritesScript+'</main><script>fetch('+JSON.stringify(listApi)+')</script>';
    else if(p.includes('/collection/')){const m=p.match(/\/collection\/(.+)-(\d+)/),slug=m?.[1]||'Programming',cid=m?.[2]||c1;body+='<h1>'+slug+'</h1><h2>Created by demo.user</h2><script>fetch("/api/collection/item_list/?collectionId='+cid+'&cursor=0")</script>';}
    else if(p.startsWith('/@_/video/')||p.startsWith('/@demo.user/video/')||p.startsWith('/@demo/video/')||p.startsWith('/@demo/photo/')){
      const vid=p.split('/').pop(),item=vid===recoveredId?{id:recoveredId,author:{uniqueId:'demo'},desc:'Recovered collection member',collected:true,video:{}}:vid===v3?{id:v3,author:{uniqueId:'demo'},desc:'Photo carousel fixture',imagePost:{images:[{imageURL:{urlList:[imageUrl]}}]}}:vid===v2?{id:v2,author:{uniqueId:'demo'},desc:'Excluded photo fixture',imagePost:{images:[{imageURL:{urlList:[imageUrl]}}]}}:{id:v1,author:{uniqueId:'demo'},desc:'Python programming fixture',collected:true,video:{playAddr:'https://v16-webapp-prime.tiktok.com/fixture.mp4'}};
      body+='<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">'+JSON.stringify({__DEFAULT_SCOPE__:{'webapp.video-detail':{statusCode:0,itemInfo:{itemStruct:item}}}})+'</script>';
    }
    if(reloadChallengeFixture&&p==='/@demo.user')body+='<div class="captcha-verify-container" role="dialog"><div id="captcha-verify-container-main-page">Verification timed out. Please close this window.</div></div>';
    return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>'+body+'</body></html>'});
  });
  const jpeg=Buffer.from(await page.evaluate(()=>{const c=document.createElement('canvas');c.width=64;c.height=64;const x=c.getContext('2d');x.fillStyle='#175c45';x.fillRect(0,0,64,64);return c.toDataURL('image/jpeg').split(',')[1];}),'base64');
  await context.route('https://p16.tiktokcdn.com/**',route=>route.fulfill({status:200,contentType:'image/jpeg',body:jpeg}));
  const tt=await context.newPage(),tiktokMethods=[];tt.on('request',request=>tiktokMethods.push({method:request.method(),url:request.url()}));await tt.goto('https://www.tiktok.com/@demo.user');await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  async function send(action,account='demo.user',args={}){return page.evaluate(async({action,account,args})=>{const [tab]=await chrome.tabs.query({url:'https://www.tiktok.com/*'});return chrome.tabs.sendMessage(tab.id,{app:'tiktok-organizer-local-v1',action,account,...args});},{action,account,args});}
  const inv=await send('inventory');assert.equal(inv.ok,true,JSON.stringify(inv));assert.equal(inv.data.complete,true,JSON.stringify(inv));assert.equal(inv.data.api.length,2);
  // Real collections page loads cards lazily, unlike the default fixture.
  await tt.evaluate(()=>{const links=[...document.querySelectorAll('a[href*="/collection/"]')],g=document.createElement('div');g.dataset.e2e='collection-item-list';Object.assign(g.style,{height:'100px',overflowY:'auto'});links[0].before(g);for(const a of links)a.style.cssText='display:block;height:180px';g.append(links[0]);links[1].remove();g.addEventListener('scroll',()=>{if(g.scrollTop>0&&!g.contains(links[1]))setTimeout(()=>g.append(links[1]),100);});});
  const firstCollection=await send('openCollections');assert.equal(firstCollection.ok,true);assert.equal(firstCollection.data.cards,1);const expanded=await send('collectionStep');assert.equal(expanded.ok,true,JSON.stringify(expanded));assert.equal(expanded.data.cards,2);assert.equal(expanded.data.done,true);const expandedInventory=await send('inventory');assert.equal(expandedInventory.data.complete,true);console.log('PASS collection cards load incrementally before inventory verification.');
  await tt.reload();await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  assert.ok((await send('favorites')).data.videos.some(x=>x.id===v1));
  assert.equal((await send('favorites','wrong.user')).ok,false);
  const started=await send('favoritesStart');assert.equal(started.ok,true,JSON.stringify(started));
  let checkpoint={...started.data,observedIds:[],idleRounds:0},collected=new Map(),finished=false;
  for(let i=0;i<30;i++){
    const step=await send('favoritesStep','demo.user',{checkpoint});assert.equal(step.ok,true,JSON.stringify(step));
    for(const video of step.data.videos){collected.set(video.id,video);checkpoint.observedIds.push(video.id);}
    checkpoint={...checkpoint,...step.data,observedIds:[...new Set(checkpoint.observedIds)]};
    if(step.data.done){finished=true;break;}
  }
  assert.equal(finished,true,'Favorites collector should detect a stable end of the virtualized list.');
  assert.deepEqual([...collected.keys()].sort(),[v1,v2,v3,v4,v5,v6].sort());
  assert.ok([...collected.values()].every(x=>x.favorite===true&&x.creator==='demo'&&x.metadataSource==='visible-dom'&&x.authentic===false));
  const resumeState={...checkpoint,status:'paused',scrollTop:checkpoint.scrollTop};
  const resumed=await send('favoritesStart','demo.user',{resume:resumeState});assert.equal(resumed.ok,true,JSON.stringify(resumed));assert.equal(resumed.data.resumed,true);
  // Large virtual window: the fast path must not skip unloaded spacer rows.
  const virtualIds=Array.from({length:130},(_,i)=>String(7800000000000000000n+BigInt(i)));
  await tt.evaluate(ids=>{const old=document.querySelector('[data-e2e="favorite-item-list"]'),g=old.cloneNode(false);old.replaceWith(g);g.style.position='relative';g.style.height='240px';const counter=document.querySelector('[data-e2e="sub-tab-posts"]');counter.textContent='Posts '+ids.length;const render=()=>{const top=g.scrollTop,start=Math.max(0,Math.floor(top/10)-2),spacer=document.createElement('div');spacer.style.height=ids.length*10+'px';g.replaceChildren(spacer);for(let i=start;i<Math.min(ids.length,start+64);i++){const a=document.createElement('a');a.href='/@demo/video/'+ids[i];a.textContent='Virtual card '+i;Object.assign(a.style,{position:'absolute',top:i*10+'px',height:'10px',width:'100%'});g.append(a);}};g.addEventListener('scroll',render);render();},virtualIds);
  const virtualStart=await send('favoritesStart');assert.equal(virtualStart.ok,true);let vc={...virtualStart.data,observedIds:[],initialExpectedCount:virtualIds.length},rewound=false,vdone=false;
  for(let i=0;i<30;i++){const s=await send('favoritesStep','demo.user',{checkpoint:vc});assert.equal(s.ok,true,JSON.stringify(s));rewound||=s.data.rewound;vc={...vc,...s.data,observedIds:[...new Set([...vc.observedIds,...s.data.videos.map(v=>v.id)])]};if(s.data.done){vdone=true;break;}}
  assert.equal(vdone,true);assert.equal(rewound,true);assert.equal(vc.conservative,true);assert.deepEqual([...vc.observedIds].sort(),virtualIds);console.log('PASS fast traversal rewinds on large virtualized grid and preserves every ID.');
  await tt.goto('https://www.tiktok.com/login');
  const loggedOut=await send('favoritesStart');assert.equal(loggedOut.ok,false,'Logged-out pages must not be collected.');
  await tt.goto('https://www.tiktok.com/@demo.user');await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  const ev=await send('evidence','demo.user',{id:v1});assert.equal(ev.ok,true,JSON.stringify(ev));assert.equal(ev.data.description,'Python programming fixture');assert.equal(ev.data.videoUrl,'https://v16-webapp-prime.tiktok.com/fixture.mp4');assert.equal(ev.data.collected,true);
  const photo=await send('evidence','demo.user',{id:v3});assert.equal(photo.ok,true,JSON.stringify(photo));assert.equal(photo.data.mediaType,'photo');assert.equal(photo.data.photoCount,1);
  await tt.goto('https://www.tiktok.com/@demo.user/video/'+v1);
  const notFavorites=await send('favoritesStart');assert.equal(notFavorites.ok,false,'A non-Favorites page must not be scanned.');
  await tt.goto('https://www.tiktok.com/@demo.user/collection/Programming-'+c1);await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/collection/item_list/')));
  const members=await send('members','demo.user',{collectionId:c1});assert.equal(members.ok,true,JSON.stringify(members));assert.deepEqual(members.data.ids,[v1]);assert.equal((await send('members','demo.user',{collectionId:c2})).ok,false);
  await tt.goto('https://www.tiktok.com/@demo.user');await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  await page.locator('[data-page=overview]').click();await page.locator('#refresh-tabs').click();
  await page.locator('#start-favorites-import').click();await page.locator('#busy-panel').waitFor({state:'visible'});
  await page.waitForFunction(()=>document.querySelector('#busy-detail').textContent.includes('Collected '),null,{timeout:15000});
  await page.locator('#pause').click();await page.locator('#busy-panel').waitFor({state:'hidden',timeout:30000});
  const pausedImport=await page.evaluate(async()=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return get('demo.user','favoritesImport','current');});
  assert.equal(pausedImport.status,'paused');assert.ok(pausedImport.count>=2);assert.ok(pausedImport.observedIds.length>=2);
  await page.locator('#start-favorites-import').click();
  await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('Collected 6 unique Favorites'),null,{timeout:60000});
  const completedImport=await page.evaluate(async()=>{const {get,list}=await import(chrome.runtime.getURL('db.mjs'));return {run:await get('demo.user','favoritesImport','current'),videos:await list('demo.user','video')};});
  assert.equal(completedImport.run.status,'completed');assert.equal(completedImport.run.count,6);assert.equal(completedImport.run.completionBasis,'stable-visible-end-and-matching-favorites-count');assert.equal(completedImport.run.expectedCount,6);
  const collectedRows=completedImport.videos.filter(v=>[v1,v2,v3,v4,v5,v6].includes(v.id));assert.equal(collectedRows.length,6);assert.ok(collectedRows.every(v=>v.favorite===true&&v.creator==='demo'&&v.metadataSource==='visible-dom'&&v.authentic===false));
  const preservedSeed=collectedRows.find(v=>v.id===v1);assert.equal(preservedSeed.description,'Seeded existing video');assert.equal(preservedSeed.legacySuggestion,'Programming');assert.equal(preservedSeed.status,'review');
  // The challenge appears only after the explicit recovery reload. The
  // dashboard must retain the actual access error and previous checkpoint.
  reloadChallengeFixture=true;
  await page.locator('#fresh-favorites-retry').click();
  await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('CAPTCHA'),null,{timeout:30000});
  const afterChallenge=await page.evaluate(async()=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return get('demo.user','favoritesImport','current');});
  assert.deepEqual(afterChallenge,completedImport.run);
  reloadChallengeFixture=false;await tt.reload();await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  // Only in this isolated browser fixture, force the final content-adapter
  // response to report a hidden document, despite the matching numeric count.
  await page.evaluate(()=>{const original=chrome.tabs.sendMessage;window.restoreFixtureSendMessage=()=>{chrome.tabs.sendMessage=original;};chrome.tabs.sendMessage=async(...args)=>{const r=await original.apply(chrome.tabs,args);return args[1]?.action==='favoritesStep'&&r?.ok&&r.data?.done?{...r,data:{...r.data,visibility:'hidden'}}:r;};});
  try{
    await page.locator('#start-favorites-import').click();
    await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('not active and visible'),null,{timeout:60000});
    const hidden=await page.evaluate(async()=>{const {get,list}=await import(chrome.runtime.getURL('db.mjs'));return {run:await get('demo.user','favoritesImport','current'),videos:await list('demo.user','video')};});
    assert.equal(hidden.run.status,'interrupted');assert.equal(hidden.run.count,6);assert.equal(hidden.run.visibility,'hidden');assert.equal(hidden.run.completionBasis,undefined);
    assert.ok(hidden.videos.filter(v=>[v1,v2,v3,v4,v5,v6].includes(v.id)).every(v=>v.favorite===true));
  }finally{await page.evaluate(()=>{window.restoreFixtureSendMessage();delete window.restoreFixtureSendMessage;});}
  // Recover through the actual visible collector before the later audit tests.
  // An interrupted checkpoint intentionally cannot authorize missing-post checks.
  await page.locator('#start-favorites-import').click();
  await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('Collected 6 unique Favorites'),null,{timeout:60000});
  const resumedVisible=await page.evaluate(async()=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return get('demo.user','favoritesImport','current');});
  assert.equal(resumedVisible.status,'completed');assert.equal(resumedVisible.completionBasis,'stable-visible-end-and-matching-favorites-count');
  console.log('PASS recovery stops on reloaded CAPTCHA; hidden count-matched scan preserves Favorites and remains interrupted.');
  await page.locator('[data-page=library]').click();await page.locator('#library-filter').selectOption('');await page.locator('#library-search').fill(v3);await page.locator('#library-rows article').getByRole('button',{name:'Preview locally'}).click();await page.locator('#media-preview').waitFor({state:'visible',timeout:30000});await page.waitForFunction(()=>document.querySelector('#media-preview-content img')?.naturalWidth>0);await page.locator('#close-preview').click();await page.locator('#library-search').fill('');
  const staged=await page.evaluate(async({v3,imageUrl,c1,c2})=>{const {analyzeEvidence}=await import(chrome.runtime.getURL('model-client.mjs'));const p=[{id:c1,name:'Programming',embedding:[1,0]},{id:c2,name:'Cooking',embedding:[-1,0]}],m={text:async()=>[1,0],ocr:async()=> 'Programming',vision:async(_,labels)=>labels.map((label,i)=>({label,score:i?.1:.9}))},base={id:v3,authentic:true,creator:'demo',description:'Programming tutorial with software and Python programming concepts in a practical code example.',checkedAt:new Date().toISOString(),captionTracks:[]},settings={ocr:true,vision:true,speech:false,deep:false,strategy:'full'},signal=new AbortController().signal;const photo=await analyzeEvidence({...base,mediaType:'photo',photoCount:1,imageUrls:[imageUrl]},p,settings,m,signal);const incomplete=await analyzeEvidence({...base,mediaType:'photo',photoCount:2,imageUrls:[imageUrl,null]},p,settings,m,signal);const triage=await analyzeEvidence({...base,mediaType:'video'},p,{...settings,strategy:'adaptive'},m,signal);const disabled=await analyzeEvidence({...base,mediaType:'photo',photoCount:1,imageUrls:[imageUrl]},p,{...settings,vision:false},m,signal);const missingVideo=await analyzeEvidence({...base,mediaType:'video',videoUrl:null,cover:imageUrl},p,{...settings,speech:true},m,signal);const {completeSourceAnalysis}=await import(chrome.runtime.getURL('core.mjs'));return {photo:photo.photoCoverage,thumbnail:!!photo.thumbnail,incomplete:incomplete.photoCoverage,triage:triage.analysisDepth,disabled:completeSourceAnalysis(disabled),missingVideo:completeSourceAnalysis(missingVideo)};},{v3,imageUrl,c1,c2});assert.equal(staged.photo.complete,true);assert.equal(staged.thumbnail,true);assert.equal(staged.incomplete.complete,false);assert.equal(staged.triage,'text-triage');assert.equal(staged.disabled,false);assert.equal(staged.missingVideo,false);console.log('PASS local preview, carousel coverage, thumbnails and adaptive text triage (mock models).');
  const forcedFull=await page.evaluate(async({v3,imageUrl,c1,c2})=>{
    const {analyzeEvidence,analysisKeyFor}=await import(chrome.runtime.getURL('model-client.mjs'));
    const {completeSourceAnalysis}=await import(chrome.runtime.getURL('core.mjs'));
    const profiles=[{id:c1,name:'Programming',embedding:[1,0]},{id:c2,name:'Cooking',embedding:[-1,0]}],settings={ocr:true,vision:true,speech:true,deep:false,strategy:'text'},signal=new AbortController().signal;
    const source={id:v3,authentic:true,creator:'demo',description:'Original fixture',checkedAt:new Date().toISOString(),captionTracks:[],mediaType:'photo',photoCount:1,imageUrls:[imageUrl]};
    const models={text:async()=>[1,0],ocr:async()=> 'Programming',vision:async(_,labels)=>labels.map(label=>({label,score:.5}))};
    const triage=await analyzeEvidence(source,profiles,settings,models,signal);
    const full=await analyzeEvidence(source,profiles,settings,models,signal,()=>{},{forceFull:true});
    return {triage:triage.analysisDepth,full:completeSourceAnalysis(full),sameKey:full.analysisKey===triage.analysisKey&&full.analysisKey===await analysisKeyFor(profiles,settings),coverage:full.photoCoverage};
  },{v3,imageUrl,c1,c2});
  assert.equal(forcedFull.triage,'text-triage');assert.equal(forcedFull.full,true);assert.equal(forcedFull.sameKey,true);assert.equal(forcedFull.coverage.analyzed,1);console.log('PASS explicit full-evidence retry bypasses text triage without changing the configured analysis key.');
  const longOCR=await page.evaluate(async({v3,imageUrl,c1,c2})=>{
    const {analyzeEvidence,LocalModels}=await import(chrome.runtime.getURL('model-client.mjs'));
    const {completeSourceAnalysis,OCR_TEXT_LIMIT,MODEL_TEXT_LIMIT,EVIDENCE_TEXT_LIMIT}=await import(chrome.runtime.getURL('core.mjs'));
    const profiles=[{id:c1,name:'Programming',embedding:[1,0]},{id:c2,name:'Cooking',embedding:[-1,0]}],settings={ocr:true,vision:true,speech:false,deep:false,strategy:'full'},signal=new AbortController().signal;
    const base={id:v3,authentic:true,creator:'demo',description:'Original fixture',checkedAt:new Date().toISOString(),captionTracks:[],mediaType:'photo',photoCount:1,imageUrls:[imageUrl]};
    let input='',ocr='x'.repeat(20427);const m={text:async text=>{input=text;return [1,0];},ocr:async()=>ocr,vision:async(_,labels)=>labels.map(label=>({label,score:.5}))};
    const valid=await analyzeEvidence(base,profiles,settings,m,signal),passedInput=input;
    ocr='x'.repeat(OCR_TEXT_LIMIT+1);const overflow=await analyzeEvidence(base,profiles,settings,m,signal);
    const clipped=await analyzeEvidence({...base,descriptionTruncated:true},profiles,settings,m,signal);
    const client=new LocalModels();let workerInput;client.run=async(action,{texts})=>{workerInput=texts[0];return [[1,0]];};await client.text('x'.repeat(EVIDENCE_TEXT_LIMIT),'passage');
    return {valid:completeSourceAnalysis(valid),ocr:valid.ocr.length,modelInput:passedInput.length,overflow:completeSourceAnalysis(overflow),overflowIssues:overflow.analysisIssues,clipped:completeSourceAnalysis(clipped),workerInput:workerInput.length,workerLimit:MODEL_TEXT_LIMIT};
  },{v3,imageUrl,c1,c2});assert.equal(longOCR.valid,true);assert.equal(longOCR.ocr,20427);assert.ok(longOCR.modelInput>20427);assert.equal(longOCR.overflow,false);assert.ok(longOCR.overflowIssues.some(x=>x.includes('OCR exceeds stored text limit')));assert.equal(longOCR.clipped,false);assert.equal(longOCR.workerInput,longOCR.workerLimit);console.log('PASS long OCR retains complete text within the bounded budget and overflow cannot unlock full-evidence eligibility.');
  const blockedRequests=[];
  await context.route('https://p16.tiktokcdn.com/blocked-*',route=>{const p=new URL(route.request().url()).pathname;blockedRequests.push(p);return route.fulfill({status:Number(p.match(/blocked-(401|403|429)/)?.[1]||200),contentType:'text/plain',body:'fixture'});});
  const accessStops=await page.evaluate(async({v3,c1,c2,imageUrl})=>{
    const {analyzeEvidence}=await import(chrome.runtime.getURL('model-client.mjs'));
    const profiles=[{id:c1,name:'Programming',embedding:[1,0]},{id:c2,name:'Cooking',embedding:[-1,0]}],root='https://p16.tiktokcdn.com/',settings={ocr:true,vision:true,speech:true,deep:false,strategy:'full'};
    let modelCalls=0,ocrCalls=0;const m={text:async()=>{modelCalls++;return [1,0];},vision:async()=>{modelCalls++;return [];},ocr:async()=>{ocrCalls++;throw Error('OCR operation timed out; source requires further review');}};
    const base={id:v3,authentic:true,creator:'demo',description:'Original fixture',checkedAt:new Date().toISOString(),captionTracks:[]},signal=new AbortController().signal;
    const results=[];
    for(const source of [
      {...base,mediaType:'photo',photoCount:2,imageUrls:[root+'blocked-401.jpg',root+'blocked-after.jpg']},
      {...base,mediaType:'video',captionTracks:[{url:root+'blocked-403.vtt',language:'en'}],videoUrl:root+'blocked-after.mp4'},
      {...base,mediaType:'video',videoUrl:root+'blocked-429.mp4',cover:root+'blocked-after.jpg'},
      {...base,mediaType:'photo',photoCount:2,imageUrls:[imageUrl,imageUrl]}
    ]){try{await analyzeEvidence(source,profiles,settings,m,signal);results.push('unexpected success');}catch(e){results.push(e.message);}}
    return {results,modelCalls,ocrCalls};
  },{v3,c1,c2,imageUrl});
  assert.match(accessStops.results[0],/Media HTTP 401/);assert.match(accessStops.results[1],/Media HTTP 403/);assert.match(accessStops.results[2],/Media HTTP 429/);assert.match(accessStops.results[3],/OCR operation timed out/);
  assert.deepEqual(blockedRequests,['/blocked-401.jpg','/blocked-403.vtt','/blocked-429.mp4']);assert.equal(accessStops.modelCalls,0);assert.equal(accessStops.ocrCalls,1);
  console.log('PASS blocked media/caption requests and systemic OCR errors stop without fallback or further inference.');
  const watchdog=await page.evaluate(async()=>{const {LocalModels}=await import(chrome.runtime.getURL('model-client.mjs'));let terminated=0,resolveInit;const hanging={recognize:()=>new Promise(()=>{}),terminate:async()=>{terminated++;}};const model=new LocalModels(()=>{},'wasm',{ocrFactory:async()=>hanging,ocrTimeout:30,ocrStartupTimeout:100});let timeout;try{await model.ocr(new Blob());}catch(e){timeout=e.message;}const paused=new LocalModels(()=>{},'wasm',{ocrFactory:async()=>hanging,ocrTimeout:5000,ocrStartupTimeout:100});const waiting=paused.ocr(new Blob()).catch(e=>e.message);await new Promise(r=>setTimeout(r,10));paused.stop(Error('Paused by test'));const cancelled=await waiting;const late=new LocalModels(()=>{},'wasm',{ocrFactory:()=>new Promise(r=>{resolveInit=r;}),ocrStartupTimeout:20});let startup;try{await late.ocr(new Blob());}catch(e){startup=e.message;}resolveInit(hanging);await new Promise(r=>setTimeout(r,10));return {timeout,cancelled,startup,terminated};});assert.match(watchdog.timeout,/OCR operation timed out/);assert.match(watchdog.startup,/OCR operation timed out/);assert.equal(watchdog.cancelled,'Paused by test');assert.equal(watchdog.terminated,3);console.log('PASS stalled OCR initialization and recognition are bounded and cancel safely.');
  await page.locator('[data-page=overview]').click();
  await page.locator('#sync-collections').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Inventory consistent'));
  await page.locator('[data-page=collections]').click();await page.locator('#audit-all-collections').click();await page.locator('#busy-panel').waitFor({state:'hidden',timeout:60000});
  const auditNotice=await page.locator('#notice').textContent();if(!auditNotice.includes('Read-only audit complete'))throw Error('Collection audit failed: '+auditNotice);
  assert.match(await page.locator('#membership-audit-status').textContent(),/2 \/ 2 collections checked/);
  const audit=await page.evaluate(async()=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return (await get('demo.user','membershipAudit','latest')).summary;});assert.equal(audit.collectionsAudited,2);assert.equal(audit.totalMemberships,2);assert.equal(audit.uniqueVideoIds,2);assert.equal(audit.duplicateMemberships,0);assert.equal(audit.complete,true);
  const [auditDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#export-membership-audit').click()]);const auditFile=JSON.parse(await readFile(await auditDownload.path(),'utf8'));assert.equal(auditFile.summary.complete,true);
  recoveryFixture=true;await page.evaluate(async id=>{const {get,put}=await import(chrome.runtime.getURL('db.mjs'));const inv=await get('demo.user','inventory','latest');await put('demo.user','inventory','latest',{snapshot:{...inv.snapshot,complete:false,reported:3}});await put('demo.user','video',id,{id,url:'https://www.tiktok.com/@demo/video/'+id,favorite:true,source:'legacy-import',status:'review'});},unavailableId);
  await page.reload();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@demo.user');await page.locator('[data-page=collections]').click();await page.locator('#audit-all-collections').click();await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('Read-only audit incomplete'),null,{timeout:60000});
  const recoveryData=await page.evaluate(async id=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return {row:await get('demo.user','video',id),audit:(await get('demo.user','membershipAudit','latest')).summary};},recoveredId);assert.equal(recoveryData.row.favorite,false);assert.equal(recoveryData.row.source,'collection-discovery');assert.equal(recoveryData.audit.complete,false);assert.equal(recoveryData.audit.collectionsAudited,1);
  const retained=await page.evaluate(async id=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return get('demo.user','membership',id);},c2);
  const retryStart=tiktokMethods.length;
  await page.locator('#audit-retry-collections').click();await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('earlier count-matched audits retained'),null,{timeout:60000});
  const retry=await page.evaluate(async({c1,c2})=>{const {get,list}=await import(chrome.runtime.getURL('db.mjs'));return {summary:(await get('demo.user','membershipAudit','latest')).summary,failed:await get('demo.user','membership',c1),retained:await get('demo.user','membership',c2),history:await list('demo.user','membershipHistory')};},{c1,c2});
  assert.equal(retry.summary.collectionsAttempted,1);assert.equal(retry.summary.collectionsRetained,1);assert.equal(retry.summary.collectionsFresh,0);assert.equal(retry.summary.totalMemberships,3);assert.equal(retry.summary.complete,false);assert.deepEqual(retry.retained,retained);assert.equal(retry.failed.snapshot.expectedCount,1);assert.equal(retry.failed.snapshot.detailCount,1);assert.equal(retry.failed.snapshot.ids.length,2);assert.ok(retry.history.some(h=>h.collectionId===c1&&h.snapshot.ids.includes(recoveredId)));
  assert.ok(tiktokMethods.slice(retryStart).filter(x=>x.url.includes('/api/collection/item_list/')||x.url.includes('/api/collection/detail/')).every(x=>new URL(x.url).searchParams.get('collectionId')===c1));
  await tt.evaluate(()=>{const e=document.createElement('div');e.id='captcha_container';document.body.append(e);});const challenge=await send('account');assert.equal(challenge.ok,false);assert.match(challenge.error,/CAPTCHA/);await tt.evaluate(()=>document.getElementById('captcha_container').remove());
  // Observed real timed-out challenge DOM: exact class and main-page ID, no old CAPTCHA ID.
  await tt.evaluate(()=>{const e=document.createElement('div');e.className='TUXModal captcha-verify-container';e.setAttribute('role','dialog');e.innerHTML='<div id="captcha-verify-container-main-page" role="main">Verification timed out. Please close this window.</div>';document.body.append(e);});
  for(const action of ['account','openCollections','openFavorites','evidence','checkKnownPost']){const result=await send(action,'demo.user',{id:'1234567890123456789'});assert.equal(result.ok,false);assert.match(result.error,/CAPTCHA/);}
  await tt.evaluate(()=>document.querySelector('.captcha-verify-container[role="dialog"]').remove());
  console.log('PASS targeted audit retries only unresolved membership, retains prior evidence, preserves partial state and stops on CAPTCHA.');
  await page.locator('[data-page=overview]').click();await page.locator('#check-known-posts').click();await page.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('known posts:'),null,{timeout:60000});const checked=await page.evaluate(async({recoveredId,unavailableId})=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return Promise.all([get('demo.user','video',recoveredId),get('demo.user','video',unavailableId)]);},{recoveredId,unavailableId});assert.equal(checked[0].availability,'available');assert.equal(checked[0].favorite,true);assert.equal(checked[0].nativeFavorite,true);assert.equal(checked[0].lastFavoriteSeenAt,undefined);assert.equal(checked[0].status,'queued');assert.equal(checked[1].availability,'unavailable');assert.equal(checked[1].favorite,true);
  await page.locator('#sync-schedule').selectOption('24');await page.locator('#save-sync-schedule').click();assert.equal((await page.evaluate(()=>chrome.storage.local.get('favoritesSyncSchedule'))).favoritesSyncSchedule.hours,24);await page.locator('#sync-schedule').selectOption('0');await page.locator('#save-sync-schedule').click();console.log('PASS partial collection discovery, independent missing-post checks, favorite preservation and periodic sync preferences.');recoveryFixture=false;
  await tt.goto('https://www.tiktok.com/@demo.user');await page.locator('#refresh-tabs').click();const [syncRunner]=await Promise.all([context.waitForEvent('page'),page.locator('#runner-sync-all').click()]);await syncRunner.waitForURL(/dashboard\.html\?job=/);await syncRunner.locator('#busy-panel').waitFor({state:'visible',timeout:30000});await syncRunner.waitForFunction(()=>document.querySelector('#busy-panel').hidden&&document.querySelector('#notice').textContent.includes('previously observed posts deferred'),null,{timeout:90000});const syncReport=await syncRunner.evaluate(async()=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return {scan:await get('demo.user','favoritesImport','current'),audit:await get('demo.user','membershipAudit','latest')};});assert.equal(syncReport.scan.count,6);assert.equal(syncReport.audit.summary.collectionsAudited,2);assert.equal(syncReport.audit.summary.collectionsRetained,1);assert.equal(syncReport.audit.summary.complete,false);await syncRunner.close();console.log('PASS read-only sync in separate processing window with targeted membership recovery.');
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
  assert.ok(tiktokMethods.every(x=>['GET','HEAD'].includes(x.method)),'Favorites collector and surrounding read-only flow must not issue TikTok write requests: '+JSON.stringify(tiktokMethods.filter(x=>!['GET','HEAD'].includes(x.method))));
  // Synthetic benchmark UI test only: no real-world accuracy claim.
  await page.evaluate(async({v4,v5,c1})=>{const {get,put,list}=await import(chrome.runtime.getURL('db.mjs'));const {analysisKeyFor}=await import(chrome.runtime.getURL('models.mjs'));const settings={ocr:true,vision:true,speech:true,deep:false,strategy:'adaptive',...(await get('demo.user','setting','preferences'))?.value};const profiles=(await list('demo.user','collection')).filter(c=>c.active!==false),analysisKey=await analysisKeyFor(profiles,settings);for(const [i,id] of [v4,v5].entries()){const v=await get('demo.user','video',id);await put('demo.user','video',id,{...v,creator:'benchmark'+i,description:'Synthetic blind evidence '+i,authentic:true,sourceHash:'fixture-hash-'+i,analysisKey,mediaType:'video',videoCoverage:{expectedFrames:4,capturedFrames:4,analyzedFrames:4,mediaDownloaded:true,audioEvidence:'native-captions',complete:true},analysisDepth:'full',analysisIssues:[],prediction:{collectionId:c1,confidence:null,automaticEligible:false},confirmed:false,status:'review'});}}, {v4,v5,c1});
  await page.reload();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@demo.user');await page.locator('[data-page=review]').click();await page.locator('#start-benchmark').click();await page.waitForFunction(()=>document.querySelector('#benchmark-item article')!==null);assert.equal(await page.locator('#standard-review-panel').isVisible(),false);assert.equal(await page.locator('#export-benchmark').isDisabled(),true);
  await page.locator('#benchmark-item select').selectOption(c1);assert.equal(await page.getByRole('button',{name:'Record independent label'}).isDisabled(),true);await page.locator('#benchmark-item input[type=checkbox]').check();await page.getByRole('button',{name:'Record independent label'}).click();await page.waitForFunction(()=>document.querySelector('#benchmark-status').textContent.includes('1 / 2'));await page.getByRole('button',{name:'Record unavailable'}).click();await page.waitForFunction(()=>!document.querySelector('#export-benchmark').disabled);
  const [benchmarkDownload]=await Promise.all([page.waitForEvent('download'),page.locator('#export-benchmark').click()]);const benchmarkReport=JSON.parse(await readFile(await benchmarkDownload.path(),'utf8'));assert.equal(benchmarkReport.summary.complete,true);assert.equal(benchmarkReport.summary.conservativeAccuracy,.5);assert.equal(benchmarkReport.summary.authorizesWrites,false);const independent=await page.evaluate(async ids=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return Promise.all(ids.map(async id=>(await get('demo.user','video',id)).confirmed));},[v4,v5]);assert.deepEqual(independent,[false,false]);const archived=await page.evaluate(async({v4,c1})=>{const {get,put,list,commitAnalyzedVideo}=await import(chrome.runtime.getURL('db.mjs'));const {mergeAnalyzedSource}=await import(chrome.runtime.getURL('core.mjs'));const old={...await get('demo.user','video',v4),confirmed:true,label:c1,sourceReview:{sourceHash:'fixture-hash-0',collectionId:c1,reviewedAt:new Date().toISOString(),fullOriginalReviewed:true}};await put('demo.user','video',v4,old);const next={...mergeAnalyzedSource(old,{sourceHash:'new-fixture-hash',analysisKey:'fixture-key',analysisDepth:'text-triage'}),id:v4};await commitAnalyzedVideo('demo.user',old,next);return {current:await get('demo.user','video',v4),history:await list('demo.user','analysisHistory')};},{v4,c1});assert.equal(archived.history.length,1);assert.equal(archived.history[0].record.sourceHash,'fixture-hash-0');assert.equal(archived.history[0].record.confirmed,true);assert.equal(archived.current.sourceHash,'new-fixture-hash');assert.equal(archived.current.confirmed,false);console.log('PASS frozen blind benchmark, independent labels, conservative accuracy and local export.');
  await tt.close();await context.unrouteAll();console.log('PASS native read adapter fixture: Favorites virtualized pagination, deduplication, pause/resume, logged-out/non-Favorites rejection, exact evidence, collection audit and no TikTok write requests.');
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
  await page.locator('[data-page=settings]').click();
  if(screenshots)await page.screenshot({path:join(proofDir,'01-delete-entry.png'),fullPage:true});
  await page.locator('#delete-account-data').click();
  await page.locator('#delete-confirmation').waitFor({state:'visible'});
  assert.equal(await page.locator('#delete-account-name').textContent(),'@another.user');
  if(screenshots)await page.screenshot({path:join(proofDir,'02-delete-confirmation.png'),fullPage:true});
  await page.locator('#confirm-delete').click();
  await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='No account selected');
  assert.match(await page.locator('#notice').textContent(),/Deleted all local Saved Organizer data for @another\.user/);
  if(screenshots)await page.screenshot({path:join(proofDir,'03-delete-complete.png'),fullPage:true});
  const deletionCheck=await page.evaluate(async()=>{
    const {db}=await import(chrome.runtime.getURL('db.mjs')),d=await db(),t=d.transaction('records','readonly');
    const rows=await new Promise((resolve,reject)=>{const r=t.objectStore('records').getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
    const active=await chrome.storage.local.get('activeAccount');
    return {remaining:rows.filter(x=>x.account==='another.user').length,activeAccount:active.activeAccount};
  });
  assert.equal(deletionCheck.remaining,0);assert.equal(deletionCheck.activeAccount,undefined);
  if(errors.length)throw Error(errors.join('\n'));
  console.log('PASS browser: installation context, navigation, direct Favorites collection, search, persistence, export, settings, account isolation.');
  if(models){
    const net=[];
    context.on('request',r=>{if(r.url().startsWith('http'))net.push({method:r.method(),url:new URL(r.url()).origin+new URL(r.url()).pathname});});
    const result=await page.evaluate(async(speechBytes)=>{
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
          ['silenceGuard',()=>m.speech(new Float32Array(16000))],
          ...(speechBytes?[['realSpeech',async()=>{const {hasAudibleSignal}=await import(chrome.runtime.getURL('core.mjs'));const ctx=new AudioContext();let decoded;try{decoded=await ctx.decodeAudioData(Uint8Array.from(speechBytes).buffer);}finally{await ctx.close();}if(!Number.isFinite(decoded.duration)||decoded.duration<1||decoded.duration>30)throw Error('Use an authentic speech clip between 1 and 30 seconds.');const offline=new OfflineAudioContext(1,Math.ceil(decoded.duration*16000),16000),source=offline.createBufferSource();source.buffer=decoded;source.connect(offline.destination);source.start();const rendered=await offline.startRendering(),audio=new Float32Array(rendered.getChannelData(0));if(!hasAudibleSignal(audio))throw Error('Authentic speech fixture is not audible.');const transcript=await m.speech(audio);return {audible:true,samples:audio.length,transcriptChars:transcript.length};}]]:[])
        ]){try{out[name]={ok:true,value:await fn()};}catch(e){out[name]={ok:false,error:String(e.message||e)};}}
        return out;
      }finally{m.stop();}
    },speechBytes);
    console.log('MODEL_RESULTS '+JSON.stringify(result));console.log('NETWORK '+JSON.stringify({requests:net.length,nonGet:net.filter(x=>!['GET','HEAD'].includes(x.method)),origins:[...new Set(net.map(x=>new URL(x.url).origin))]}));
    assert.ok(Object.values(result).every(x=>x.ok),JSON.stringify(result));
    assert.match(result.ocr.value,/LOCAL OCR TEST/i);assert.equal(result.text.value.finite,true);assert.equal(result.text.value.dimensions,384);assert.equal(result.vision.value.length,2);assert.equal(result.silenceGuard.value,'','Near-silent audio must not be sent to Whisper or turned into a transcript.');
    if(speechBytes){assert.equal(result.realSpeech.value.audible,true);assert.ok(result.realSpeech.value.transcriptChars>0);console.log('PASS actual Whisper inference on hash-verified audible local audio; transcript not logged. SHA-256 '+speechSha);}else console.log('SKIP actual Whisper inference: no hash-verified authentic speech fixture supplied.');
    assert.equal(net.some(x=>!['GET','HEAD'].includes(x.method)),false);
    console.log('PASS OCR, E5, CLIP and silence guard'+(speechBytes?', plus real Whisper inference':' (Whisper initialization not exercised)')+'; not an accuracy benchmark.');
  }
}finally{await context?.close();await rm(testRoot,{recursive:true,force:true});}

