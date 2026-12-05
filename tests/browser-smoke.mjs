import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir,cp,readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {existsSync} from 'node:fs';
const root=resolve(import.meta.dirname,'..'),dist=join(root,'dist','extension'),models=process.argv.includes('--models'),local=join(root,'.local');
await mkdir(local,{recursive:true});
if(!existsSync(join(dist,'manifest.json')))throw Error('Run npm run build first.');
const testRoot=await mkdtemp(join(local,'browser-test-'));
let context;
try{
  const path=join(testRoot,'extension');await cp(dist,path,{recursive:true});
  if(models){
    // Isolated fixture manifest only: avoid interactive permission prompts in the test browser.
    const m=JSON.parse(await readFile(join(path,'manifest.json'),'utf8'));
    m.host_permissions=[...m.host_permissions,...m.optional_host_permissions.filter(x=>x.includes('huggingface.co')||x.includes('hf.co'))];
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
  const data={Activity:{'Favorite Videos':{FavoriteVideoList:[{Link:'https://www.tiktok.com/@demo/video/1234567890123456789'},{Link:'https://www.tiktok.com/@demo/photo/2234567890123456789'}]},'Watch History':[{Link:'https://www.tiktok.com/@demo/video/9999999999999999999'}]}};
  await page.locator('#favorite-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))});
  await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('2 favorites imported'));
  await page.locator('[data-page=library]').click();await page.waitForFunction(()=>document.querySelector('#library-count').textContent==='1–2 of 2');assert.equal(await page.locator('#library-rows article').count(),2);
  await page.locator('#library-search').fill('1234567890123456789');assert.equal(await page.locator('#library-rows article').count(),1);
  await page.locator('[data-page=settings]').click();await page.locator('#setting-vision').uncheck();await page.locator('#save-settings').click();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('Settings saved'));
  const [backup]=await Promise.all([page.waitForEvent('download'),page.locator('#export-backup').click()]);assert.match(backup.suggestedFilename(),/organizer-backup-demo.user.json/);
  const localJson=JSON.parse(await readFile(await backup.path(),'utf8'));assert.equal(localJson.account,'demo.user');assert.equal(localJson.records.filter(x=>x.kind==='video').length,2);
  await page.reload();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@demo.user');await page.locator('[data-page=settings]').click();assert.equal(await page.locator('#setting-vision').isChecked(),false);
  // Synthetic first-party site fixture. No live TikTok traffic or account data.
  const c1='3334567890123456789',c2='4444567890123456789',v1='1234567890123456789',v2='2234567890123456789';
  const nav='<a data-e2e="profile-icon" href="/@demo.user">Profile</a>';
  const listApi='/api/user/collection_list/?cursor=0';
  await context.route('https://www.tiktok.com/**',async route=>{
    const u=new URL(route.request().url()),p=u.pathname;
    const reply=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
    if(p==='/api/user/collection_list/')return reply(u.searchParams.get('cursor')==='0'?{status_code:0,total:2,collectionList:[{collectionId:c1,name:'Programming',total:1}],hasMore:true,cursor:'1'}:{status_code:0,total:2,collectionList:[{collectionId:c2,name:'Cooking',total:1}],hasMore:false,cursor:'2'});
    if(p==='/api/collection/item_list/')return reply({status_code:0,itemList:[{id:v1}],hasMore:false});
    if(p==='/api/collection/detail/')return reply({status_code:0,collectionInfo:{collectionId:c1,name:'Programming',total:1}});
    let body=nav;
    if(p==='/@demo.user')body+='<button>Collections 2</button><main><a href="/@demo.user/collection/Programming-'+c1+'">Programming 1 videos</a><a href="/@demo.user/collection/Cooking-'+c2+'">Cooking 1 videos</a><div data-e2e="favorite-item-list"><a href="/@demo/video/'+v1+'">Tutorial</a></div></main><script>fetch('+JSON.stringify(listApi)+')</script>';
    else if(p.includes('/collection/'))body+='<h1>Programming</h1><h2>Created by demo.user</h2><script>fetch("/api/collection/item_list/?collectionId='+c1+'&cursor=0")</script>';
    else if(p.startsWith('/@_/video/'))body+='<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">'+JSON.stringify({__DEFAULT_SCOPE__:{'webapp.video-detail':{statusCode:0,itemInfo:{itemStruct:{id:v1,author:{uniqueId:'demo'},desc:'Python programming fixture',video:{}}}}}})+'</script>';
    return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body>'+body+'</body></html>'});
  });
  const tt=await context.newPage();await tt.goto('https://www.tiktok.com/@demo.user');await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/user/collection_list/')));
  async function send(action,account='demo.user',args={}){return page.evaluate(async({action,account,args})=>{const [tab]=await chrome.tabs.query({url:'https://www.tiktok.com/*'});return chrome.tabs.sendMessage(tab.id,{app:'tiktok-organizer-local-v1',action,account,...args});},{action,account,args});}
  const inv=await send('inventory');assert.equal(inv.ok,true,JSON.stringify(inv));assert.equal(inv.data.complete,true,JSON.stringify(inv));assert.equal(inv.data.api.length,2);
  assert.equal((await send('favorites')).data.videos[0].id,v1);
  assert.equal((await send('favorites','wrong.user')).ok,false);
  const ev=await send('evidence','demo.user',{id:v1});assert.equal(ev.ok,true,JSON.stringify(ev));assert.equal(ev.data.description,'Python programming fixture');
  assert.equal((await send('evidence','demo.user',{id:v2})).ok,false);
  await tt.goto('https://www.tiktok.com/@demo.user/collection/Programming-'+c1);await tt.waitForFunction(()=>performance.getEntriesByType('resource').some(x=>x.name.includes('/api/collection/item_list/')));
  const members=await send('members','demo.user',{collectionId:c1});assert.equal(members.ok,true,JSON.stringify(members));assert.deepEqual(members.data.ids,[v1]);assert.equal((await send('members','demo.user',{collectionId:c2})).ok,false);
  await tt.close();await context.unrouteAll();console.log('PASS native read adapter fixture: two-page collection inventory, favorite scope, exact evidence, owner mismatch and independent membership count.');
  await page.locator('[data-page=overview]').click();await page.locator('#account-input').fill('another.user');await page.locator('#save-account').click();await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@another.user');await page.waitForFunction(()=>document.querySelector('#metrics .metric strong').textContent==='0');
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
    assert.match(result.ocr.value,/LOCAL OCR TEST/i);assert.equal(result.text.value.finite,true);assert.ok(result.text.value.dimensions>0);assert.equal(result.vision.value.length,2);assert.equal(typeof result.speech.value,'string');
    assert.equal(net.some(x=>!['GET','HEAD'].includes(x.method)),false);
    console.log('PASS all four model smoke tests (not an accuracy benchmark).');
  }
}finally{await context?.close();await rm(testRoot,{recursive:true,force:true});}
