import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
const root=resolve(import.meta.dirname,'..'),dist=join(root,'dist','extension'),local=join(root,'.local');
await mkdir(local,{recursive:true});const profile=await mkdtemp(join(local,'scale-profile-'));
const account='stress.user',N=2641,C=47;
const ids=Array.from({length:N},(_,i)=>String(7700000000000000000n+BigInt(i))),old='7799999999999999999';
const cols=Array.from({length:C},(_,i)=>({collectionId:String(7600000000000000000n+BigInt(i)),name:'Collection-'+String(i+1).padStart(2,'0'),total:i<10?1:0}));
let available=8,context,tt,page,extensionId;const requests=[],errors=[];
async function open(){
  context=await chromium.launchPersistentContext(profile,{channel:'chromium',headless:true,viewport:{width:1440,height:900},args:['--disable-extensions-except='+dist,'--load-extension='+dist]});
  context.on('request',r=>{if(r.url().startsWith('https://www.tiktok.com/'))requests.push(r.method());});
  await context.route('https://www.tiktok.com/**',async route=>{
    const u=new URL(route.request().url()),p=u.pathname,reply=x=>route.fulfill({contentType:'application/json',body:JSON.stringify(x)});
    if(p==='/api/user/collection_list/'){const cursor=Number(u.searchParams.get('cursor')||0);return reply({status_code:0,total:C,collectionList:cols.slice(cursor,cursor+30),hasMore:cursor+30<C,cursor:String(cursor+30)});}
    if(p==='/api/collection/item_list/'||p==='/api/collection/detail/'){
      const i=cols.findIndex(c=>c.collectionId===u.searchParams.get('collectionId')),c=cols[i];if(!c)return reply({status_code:1});
      return reply(p.includes('detail')?{status_code:0,collectionInfo:c}:{status_code:0,itemList:c.total?[{id:ids[i]}]:[],hasMore:false});
    }
    const nav='<a data-e2e="profile-icon" href="/@'+account+'">Profile</a>';
    let body=nav;
    if(p==='/@'+account){const cards=cols.map(c=>'<a href="/@'+account+'/collection/'+c.name+'-'+c.collectionId+'">'+c.name+' '+c.total+' videos</a>').join('');
      body+='<div><button data-e2e="sub-tab-posts">Posts '+N+'</button><button data-e2e="sub-tab-collections">Collections '+C+'</button></div><div data-e2e="favorites-item-list" style="height:240px;overflow:auto;display:grid;grid-template-columns:repeat(10,1fr);grid-auto-rows:14px"></div><section>'+cards+'</section><script>(()=>{const ids='+JSON.stringify(ids.slice(0,available))+';const g=document.querySelector("[data-e2e=favorites-item-list]");let cursor=0,pending=false;function more(){const end=Math.min(cursor+200,ids.length);for(;cursor<end;cursor++){const a=document.createElement("a");a.href="/@creator/"+(cursor%4===0?"photo":"video")+"/"+ids[cursor];a.textContent="Fixture post "+cursor;g.append(a);}pending=false;}g.addEventListener("scroll",()=>{if(cursor>=ids.length||pending||g.scrollTop+g.clientHeight<g.scrollHeight-4)return;pending=true;setTimeout(more,cursor>=2400?3200:50);});more();fetch("/api/user/collection_list/?cursor=0");})()</script>';
    }else if(p.includes('/collection/')){const c=cols.find(x=>p.endsWith('-'+x.collectionId));body+='<h1>'+c.name+'</h1><h2>Created by '+account+'</h2><script>fetch("/api/collection/item_list/?collectionId='+c.collectionId+'&cursor=0")</script>';}
    return route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>'+body+'</body></html>'});
  });
  const w=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:30000});extensionId=new URL(w.url()).hostname;
  page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));await page.goto('chrome-extension://'+extensionId+'/dashboard.html');await page.locator('#active-account').waitFor();
  tt=await context.newPage();await tt.goto('https://www.tiktok.com/@'+account);await page.locator('#refresh-tabs').click();
  if((await page.locator('#active-account').textContent())!=='@'+account){await page.locator('#account-input').fill(account);await page.locator('#save-account').click();}
  await page.waitForFunction(a=>document.querySelector('#active-account').textContent==='@'+a,account);await page.waitForFunction(()=>!document.querySelector('#start-favorites-import').disabled);
}
async function snapshot(){return page.evaluate(async a=>{const {get,list}=await import(chrome.runtime.getURL('db.mjs'));const rows=await list(a,'video');return {run:await get(a,'favoritesImport','current'),count:rows.length,favorites:rows.filter(v=>v.favorite).length,old:rows.find(v=>v.id==='7799999999999999999'),unique:new Set(rows.map(v=>v.id)).size};},account);}
async function finish(){await page.locator('#busy-panel').waitFor({state:'hidden',timeout:180000});return snapshot();}
try{
  await open();await page.evaluate(async({a,id})=>{const {mergeVideos}=await import(chrome.runtime.getURL('db.mjs'));await mergeVideos(a,[{id,url:'https://www.tiktok.com/@creator/video/'+id,favorite:true,source:'visible-favorites',description:'Historical fixture',confirmed:true}]);},{a:account,id:old});
  await page.locator('#start-favorites-import').click();await page.locator('#busy-panel').waitFor({state:'visible'});const partial=await finish();assert.equal(partial.run.status,'partial');assert.equal(partial.run.count,8);assert.equal(partial.run.expectedCount,N);assert.equal(partial.old.favorite,true);console.log('PASS mismatch remains partial; old favorite untouched.');
  available=N;await tt.reload();await page.locator('#start-favorites-import').click();await page.waitForFunction(()=>/Collected [1-9]\d{2,}/.test(document.querySelector('#busy-detail').textContent),null,{timeout:30000});await page.locator('#pause').click();const paused=await finish();assert.equal(paused.run.status,'paused');assert.ok(paused.run.count>=100);console.log('PASS paused at '+paused.run.count+' unique IDs.');
  await tt.close();await page.close();await context.close();context=null;await open();const started=Date.now();const [runner]=await Promise.all([context.waitForEvent('page'),page.locator('#runner-import').click()]);await runner.waitForURL(/dashboard\.html\?job=/);await runner.locator('#busy-panel').waitFor({state:'visible',timeout:30000});await page.close();page=runner;const complete=await finish();assert.equal(complete.run.status,'completed');assert.equal(complete.run.count,N);assert.equal(complete.run.expectedCount,N);assert.equal(complete.run.notObserved,1);assert.equal(complete.favorites,N);assert.equal(complete.count,N+1);assert.equal(complete.unique,N+1);assert.equal(complete.old.favorite,false);assert.equal(complete.old.description,'Historical fixture');console.log('PASS 2641 favorites after browser restart in independent processing window in '+Math.round((Date.now()-started)/1000)+' seconds; main dashboard closed, all unique, previous history preserved.');
  await page.locator('#sync-collections').click();await page.locator('#busy-panel').waitFor({state:'hidden',timeout:60000});assert.match(await page.locator('#notice').textContent(),/Inventory consistent/);await page.locator('[data-page=collections]').click();await page.locator('#audit-all-collections').click();await page.locator('#busy-panel').waitFor({state:'hidden',timeout:180000});const audit=await page.evaluate(async a=>{const {get}=await import(chrome.runtime.getURL('db.mjs'));return (await get(a,'membershipAudit','latest')).summary;},account);assert.equal(audit.collectionsAudited,C);assert.equal(audit.complete,true);assert.equal(audit.uniqueVideoIds,10);console.log('PASS all 47 synthetic collections and exact member readback.');
  await page.locator('[data-page=library]').click();await page.locator('#library-media').selectOption('photo');await page.locator('#library-view').selectOption('grid');assert.ok(await page.locator('#library-rows').evaluate(e=>e.classList.contains('grid-view')));assert.ok((await page.locator('#library-rows article').count())>0);await page.locator('#select-visible').click();assert.match(await page.locator('#selection-count').textContent(),/30 selected/);await page.locator('#clear-selection').click();assert.match(await page.locator('#selection-count').textContent(),/0 selected/);
  await page.close();page=await context.newPage();await page.goto('chrome-extension://'+extensionId+'/dashboard.html');await page.waitForFunction(()=>document.querySelector('#active-account').textContent==='@stress.user');await page.locator('[data-page=settings]').click();await page.locator('#ui-language').selectOption('nl');await page.locator('#apply-language').click();await page.waitForFunction(()=>document.documentElement.lang==='nl');assert.match(await page.locator('[data-page=overview]').textContent(),/Overzicht/);console.log('PASS Dutch UI language preference persisted.');
  assert.deepEqual(errors,[]);assert.ok(requests.every(x=>['GET','HEAD'].includes(x)));console.log('PASS filters, selection, grid and no TikTok write requests.');
}finally{await context?.close();await rm(profile,{recursive:true,force:true});}
