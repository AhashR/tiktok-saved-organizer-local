import {get,put,list} from './db.mjs';
import {validOwner,validId,sha256} from './core.mjs';
import {initializeLanguage} from './i18n.mjs';
const APP='tiktok-organizer-local-v1';
const $=id=>document.getElementById(id);
let activeTab=null,context=null;
function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
async function selectedTab(){
  const [tab]=await chrome.tabs.query({active:true,lastFocusedWindow:true});
  if(!tab?.id||!tab.url?.startsWith('https://www.tiktok.com/'))throw Error('Open the TikTok post in the active browser tab first.');
  return tab;
}
async function pageContext(tab){
  try{
    const result=await chrome.tabs.sendMessage(tab.id,{app:APP,action:'pageContext'});
    if(!result?.ok)throw Error(result?.error||'TikTok page context unavailable.');
    return result.data;
  }
  catch(e){
    if(!/Receiving end does not exist|Could not establish connection|message port closed/i.test(String(e.message||e)))throw e;
    await chrome.scripting.executeScript({target:{tabId:tab.id},files:['content.js']});
    const result=await chrome.tabs.sendMessage(tab.id,{app:APP,action:'pageContext'});
    if(!result?.ok)throw Error(result?.error||'TikTok page context unavailable.');
    return result.data;
  }
}
async function refresh(){
  try{
    activeTab=await selectedTab();context=await pageContext(activeTab);
    if(!validOwner(context?.owner)){ $('context').textContent='Your own TikTok profile is not recognized. Sign in and open TikTok again.';$('capture-frame').disabled=true;return;}
    if(!context.post||!validId(context.post.id)){$('context').textContent='Signed in as @'+context.owner+'. Open an individual TikTok video or photo post to capture a frame.';$('capture-frame').disabled=true;return;}
    const record=await get(context.owner,'video',context.post.id);
    if(!record){$('context').textContent='@'+context.owner+' · '+context.post.id+' · Import this post into the local library first.';$('capture-frame').disabled=true;return;}
    if(record.excluded){$('context').textContent='This post is excluded from the active scope. Frame capture is disabled.';$('capture-frame').disabled=true;return;}
    $('context').textContent='@'+context.owner+' · '+context.post.id+' · '+(context.post.mediaType||'post')+' · '+(record.manualFrame?'A frame is already saved':'Ready to capture');
    $('capture-frame').disabled=false;
  }catch(e){$('context').textContent=String(e.message||e);$('capture-frame').disabled=true;}
}
$('capture-frame').addEventListener('click',async()=>{
  $('capture-frame').disabled=true;status('Capturing the visible TikTok tab…');
  try{
    activeTab=await selectedTab();context=await pageContext(activeTab);
    if(!validOwner(context?.owner)||!validId(context?.post?.id))throw Error('The active tab is not an individual post on a recognized signed-in TikTok account.');
    const record=await get(context.owner,'video',context.post.id);
    if(!record||record.excluded)throw Error('This post is not in the active local library.');
    const dataUrl=await chrome.tabs.captureVisibleTab(activeTab.windowId,{format:'jpeg',quality:78});
    const afterTab=await selectedTab(),afterContext=await pageContext(afterTab);
    if(afterTab.id!==activeTab.id||afterContext.owner!==context.owner||afterContext.post?.id!==context.post.id)throw Error('The active post changed during capture. No screenshot was saved.');
    const response=await fetch(dataUrl),blob=await response.blob();
    if(blob.type!=='image/jpeg'||blob.size<1000||blob.size>5*1024*1024)throw Error('Screenshot is empty or exceeds the 5 MB limit.');
    const digest=await sha256(new Uint8Array(await blob.arrayBuffer()));
    const frame={blob,sha256:digest,capturedAt:new Date().toISOString(),sourceUrl:context.post.url,kind:'visible-tab-screenshot'};
    await put(context.owner,'video',context.post.id,{...record,manualFrame:frame,status:'queued',error:''});
    await chrome.storage.local.set({activeAccount:context.owner});
    $('preview').src=dataUrl;$('preview').hidden=false;
    status('Frame saved locally for '+context.post.id+'. Reopen the dashboard and analyze queued items.');
    $('context').textContent='@'+context.owner+' · '+context.post.id+' · SHA-256 '+digest;
  }catch(e){status(String(e.message||e),true);}
  finally{$('capture-frame').disabled=false;}
});
$('open-dashboard').addEventListener('click',async()=>{
  const url=chrome.runtime.getURL('dashboard.html'),tabs=await chrome.tabs.query({url});
  if(tabs.length){await chrome.tabs.update(tabs[0].id,{active:true});await chrome.windows.update(tabs[0].windowId,{focused:true});}
  else await chrome.tabs.create({url});
  window.close();
});
for(const [id,page] of [['open-library','library'],['open-review','review']])$(id).addEventListener('click',async()=>{await chrome.tabs.create({url:chrome.runtime.getURL('dashboard.html?page='+page)});window.close();});
async function localProgress(){const {activeAccount}=await chrome.storage.local.get('activeAccount');if(!validOwner(activeAccount)){$('local-progress').textContent='No local account selected.';return;}const r=await get(activeAccount,'favoritesImport','current'),runs=await list(activeAccount,'batchRun'),last=runs.sort((a,b)=>String(b.startedAt||'').localeCompare(String(a.startedAt||'')))[0];$('local-progress').textContent='@'+activeAccount+' · '+(r?(r.count||0)+(Number.isSafeInteger(r.expectedCount)?' / '+r.expectedCount:'')+' favorites · '+r.status:'No Favorites scan')+(last?' · Analysis '+last.processed+' / '+last.queued+' ('+last.status+')':'');}
initializeLanguage().catch(()=>{}).finally(()=>{localProgress().catch(()=>{$('local-progress').textContent='Local progress is unavailable. Open the dashboard.';});refresh().catch(e=>status(String(e.message||e),true));});

