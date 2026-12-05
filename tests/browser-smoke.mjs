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
