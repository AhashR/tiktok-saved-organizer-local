import {ownerKey,validOwner,validId,videoLink,collectionLink,parseLegacy,parseScopeExclusions,parsePhotoDecisionPlan,parseLegacyJournal,inventoryStatus,evidenceText,sha256,modelSignature,validateModel,predict,MIN_CONFIDENCE,clean} from './core.mjs';
import {list,get,put,putMany,mergeVideos,exportAccount,deleteAccountData,importBackup,importHistorical} from './db.mjs';
import {LocalModels,analyzeEvidence,captureNativeEvidence,analysisKeyFor} from './model-client.mjs';
import {MODELS,MODEL_ORIGINS,MEDIA_ORIGINS,TEXT_KEY,VERSION} from './models.mjs';
import {prepareManual,reconcileManual} from './placement.mjs';
import {createEvidenceArchive} from './archive.mjs';
const APP='tiktok-organizer-local-v1';
const DEFAULT={ocr:true,vision:true,speech:true,deep:false,device:'wasm',batchLimit:'all',intervalSeconds:1};
const $=id=>document.getElementById(id);
const state={account:'',settings:{...DEFAULT},videos:[],collections:[],journal:[],legacyJournal:[],legacyMemberships:[],legacyExceptions:[],scopeExclusions:[],photoDecisions:[],memberships:[],batchRuns:[],legacyAudit:null,membershipAudit:null,favoritesImport:null,inventory:null,model:null,busy:false,stop:false,controller:null,tabId:null,page:'overview',libraryPage:0,reviewPage:0,models:null};
let deleteTarget=null;
const labels={queued:'Queued',analyzing:'Interrupted analysis',review:'Needs review',suggested:'Eligible suggestion',needs_content:'Missing content',error:'Analysis error',confirmed:'Confirmed',excluded:'Excluded'};
const el=(tag,text='',cls='')=>{const x=document.createElement(tag);if(text!==''&&text!=null)x.textContent=String(text);if(cls)x.className=cls;return x;};
const button=(text,action,cls='secondary')=>{const x=el('button',text,cls);x.addEventListener('click',action);x.disabled=state.busy;return x;};
const link=(text,url)=>{const a=el('a',text);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;};
const errorText=e=>String(e?.message||e).slice(0,500);
const setNotice=(text,error=false)=>{const n=$('notice');n.hidden=!text;n.textContent=text;n.classList.toggle('error',error);};
const progress=(data={})=>{$('busy-detail').textContent=String(data.message||'');if(Number.isFinite(data.progress))$('busy-progress').value=Math.max(0,Math.min(100,data.progress));else $('busy-progress').removeAttribute('value');};
function goto(page){
  if(!['overview','library','review','collections','activity','settings'].includes(page))return;
  state.page=page;
  for(const s of document.querySelectorAll('.page'))s.hidden=s.id!=='page-'+page;
  for(const b of document.querySelectorAll('[data-page]')){if(b.dataset.page===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
  $('page-title').textContent=page[0].toUpperCase()+page.slice(1);
  render();window.scrollTo({top:0});
}
function requireAccount(){if(!state.account)throw Error('Choose your TikTok account in Overview first.');return state.account;}
function busyUI(active,title='Working'){
  state.busy=active;$('busy-panel').hidden=!active;$('busy-title').textContent=title;
  if(active){state.stop=false;state.controller=new AbortController();progress({message:'Starting…'});}
  for(const b of document.querySelectorAll('button:not([data-page]):not([data-goto]),input,select')){
    if(b.id==='pause')continue;b.disabled=active;
  }
  $('pause').disabled=!active;
}
async function withTask(title,fn,{account=true}={}){
  if(state.busy){setNotice('Another task is running.',true);return;}
  if(account&&!state.account){setNotice('Choose your account first.',true);goto('overview');return;}
  busyUI(true,title);setNotice('');
  try{
    if(!navigator.locks)throw Error('This browser does not support safe exclusive processing. Use a current Chromium browser.');
    await navigator.locks.request('tiktok-local-organizer:'+String(state.account||'setup'),{mode:'exclusive',ifAvailable:true},async lock=>{
      if(!lock)throw Error('This account is open in another processing tab. Stop that task first.');
      if(state.account)await reload(false);
      await fn(state.controller.signal);
    });
  }catch(e){setNotice(errorText(e),true);}
  finally{state.models?.stop();state.models=null;busyUI(false);if(state.account)await reload().catch(e=>setNotice(errorText(e),true));else render();}
}
async function permissions({models=true,media=true}={}){
  // Must run in the direct user gesture, before asynchronous storage reads.
  const origins=[...(models?MODEL_ORIGINS:[]),...(media?MEDIA_ORIGINS:[])];
  if(!origins.length)return true;
  try{return await chrome.permissions.request({origins});}catch(e){setNotice('Permission request failed: '+errorText(e),true);return false;}
}
function localModels(){if(!state.models)state.models=new LocalModels(progress,state.settings.device);return state.models;}
async function tabs(){
  const results=await chrome.tabs.query({url:'https://www.tiktok.com/*'});
  const selected=$('tab-select'),old=Number(selected.value)||state.tabId;
  selected.replaceChildren(el('option',results.length?'Choose a TikTok tab':'No TikTok tab open'));
  selected.firstChild.value='';
  for(const t of results){const option=el('option',String(t.title||'TikTok').slice(0,80)+' · '+new URL(t.url).pathname);option.value=String(t.id);selected.append(option);}
  if(results.some(t=>t.id===old))selected.value=String(old);else if(results.length===1)selected.value=String(results[0].id);
  state.tabId=Number(selected.value)||null;
  return results;
}
async function call(action,args={},explicitTab=null){
  const id=explicitTab??state.tabId;if(!id)throw Error('Choose an open TikTok tab on Overview.');
  const tab=await chrome.tabs.get(id);
  if(!tab.url?.startsWith('https://www.tiktok.com/'))throw Error('Selected tab is no longer on TikTok.');
  const message={app:APP,action,account:state.account,...args};
  let result;
  try{result=await chrome.tabs.sendMessage(id,message);}
  catch(e){
    if(!/Receiving end does not exist|Could not establish connection|message port closed/i.test(errorText(e)))throw e;
    // Existing tabs from before installation may not yet have the content script.
    await chrome.scripting.executeScript({target:{tabId:id},files:['content.js']});
    result=await chrome.tabs.sendMessage(id,message);
  }
  if(!result?.ok)throw Error(result?.error||'TikTok tab did not return valid evidence.');
  return result.data;
}
async function collectionTab(collection){
  const results=await chrome.tabs.query({url:'https://www.tiktok.com/*'});
  const matches=results.filter(t=>{try{return new URL(t.url).pathname.match(/\/collection\/.+-(\d{8,22})\/?$/)?.[1]===collection.id&&new URL(t.url).pathname.toLowerCase().startsWith('/@'+state.account+'/');}catch{return false;}});
  if(matches.length!==1)throw Error('Open exactly one tab for the selected collection (use Open collection), then retry.');
  return matches[0].id;
}
async function waitForTabComplete(tabId,signal,timeout=45000){
  const current=await chrome.tabs.get(tabId);if(current.status==='complete')return;
  await new Promise((resolve,reject)=>{
    let done=false,timer;
    const finish=e=>{if(done)return;done=true;clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);signal?.removeEventListener('abort',abort);e?reject(e):resolve();};
    const listener=(id,change)=>{if(id===tabId&&change.status==='complete')finish();};
    const abort=()=>finish(signal.reason||Error('Cancelled'));
    timer=setTimeout(()=>finish(Error('TikTok collection page load timed out.')),timeout);
    chrome.tabs.onUpdated.addListener(listener);signal?.addEventListener('abort',abort,{once:true});
    if(signal?.aborted)abort();
  });
}
async function navigateTabAndWait(tabId,url,signal,timeout=45000){
  const current=await chrome.tabs.get(tabId);if(current.url===url&&current.status==='complete')return;
  await new Promise((resolve,reject)=>{
    let done=false,timer;
    const finish=e=>{if(done)return;done=true;clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);signal?.removeEventListener('abort',abort);e?reject(e):resolve();};
    const listener=(id,change,tab)=>{if(id===tabId&&tab?.url===url&&change.status==='complete')finish();};
    const abort=()=>finish(signal.reason||Error('Cancelled'));
    timer=setTimeout(()=>finish(Error('TikTok navigation timed out.')),timeout);
    chrome.tabs.onUpdated.addListener(listener);signal?.addEventListener('abort',abort,{once:true});
    chrome.tabs.update(tabId,{url}).then(tab=>{if(tab.url===url&&tab.status==='complete')finish();},finish);
    if(signal?.aborted)abort();
  });
}
async function readMembers(collectionId){
  const c=state.collections.find(x=>x.id===collectionId);if(!c)throw Error('Collection not in local inventory');
  return call('members',{collectionId},await collectionTab(c));
}
async function setAccount(account){
  const a=ownerKey(account);if(!validOwner(a))throw Error('Enter a valid TikTok username.');
  state.account=a;$('account-input').value=a;
  await chrome.storage.local.set({activeAccount:a});
  state.libraryPage=state.reviewPage=0;
  await reload();
}
async function reload(redraw=true){
  if(!state.account)return;
  const a=state.account;
  const [v,c,j,inv,model,settings,legacyJournal,legacyMemberships,legacyExceptions,scopeExclusions,photoDecisions,memberships,batchRuns,legacyAudit,membershipAudit,favoritesImport]=await Promise.all([
    list(a,'video'),list(a,'collection'),list(a,'journal'),get(a,'inventory','latest'),get(a,'model','latest'),get(a,'setting','preferences'),
    list(a,'legacyJournal'),list(a,'legacyMembership'),list(a,'legacyException'),list(a,'scopeExclusion'),list(a,'photoDecision'),list(a,'membership'),list(a,'batchRun'),get(a,'legacyAudit','current'),get(a,'membershipAudit','latest'),get(a,'favoritesImport','current')
  ]);
  state.videos=v;state.collections=c.filter(x=>x.active!==false).sort((a,b)=>a.name.localeCompare(b.name));state.journal=j;state.legacyJournal=legacyJournal;state.legacyMemberships=legacyMemberships;state.legacyExceptions=legacyExceptions;state.scopeExclusions=scopeExclusions;state.photoDecisions=photoDecisions;state.memberships=memberships;state.batchRuns=batchRuns;state.legacyAudit=legacyAudit||null;state.membershipAudit=membershipAudit||null;state.favoritesImport=favoritesImport||null;state.inventory=inv?.snapshot||null;state.model=model?.value||null;state.settings={...DEFAULT,...(settings?.value||{})};
  if(redraw){updateSettings();render();}
}
function updateSettings(){
  for(const k of ['ocr','vision','speech','deep'])$('setting-'+k).checked=!!state.settings[k];
  $('setting-device').value=state.settings.device;
  $('setting-batch-limit').value=String(state.settings.batchLimit??'all');
  $('setting-interval').value=String(state.settings.intervalSeconds??1);
}
function invMessage(){
  if(!state.account)return 'Choose your TikTok account first.';
  if(!state.inventory)return 'No collection inventory yet. Sync from your own TikTok profile.';
  const i=state.inventory,g=inventoryStatus(i,state.account);
  const c=i.cards?.length??0,a=i.api?.length??0,n=i.reported??'unknown';
  return 'Visible cards '+c+' / '+n+' · Native list '+a+' / '+(i.apiTotal??'unknown')+'. '+g.reason+(i.error?' '+i.error:'');
}
function modelMessage(){
  const m=state.model;
  if(!m)return 'No validated personal model yet. Confirm authentic examples, then train & validate. Ranking scores are not probabilities; automatic eligibility remains off.';
  const {train,tune,calibration,test}=m.counts||{};
  const t=m.test||{},precision=t.total?(100*t.correct/t.total).toFixed(1)+'%':'not measurable';
  return (m.passed?'Independent validation passed for '+m.classes.length+' collection(s).':'Independent validation has not passed.')+' Train '+(train||0)+' · Tune '+(tune||0)+' · Calibrate '+(calibration||0)+' · Test '+(test||0)+'. Accepted held-out results '+(t.correct||0)+' / '+(t.total||0)+'; precision '+precision+'. Settings, evidence or collection changes invalidate the old model.';
}
function render(){
  $('active-account').textContent=state.account?'@'+state.account:'No account selected';
  $('setup-state').textContent=state.account&&state.videos.length&&state.collections.length?'Ready to analyze':'Setup';
  $('inventory-status').textContent=invMessage();$('collection-inventory').textContent=invMessage();$('model-status').textContent=modelMessage();
  const metrics=$('metrics');metrics.replaceChildren();
  const stats=[['Imported posts',state.videos.length],['Active scope',state.videos.filter(v=>!v.excluded).length],['Excluded',state.videos.filter(v=>v.excluded).length],['Analyzed',state.videos.filter(v=>v.authentic&&v.prediction).length]];
  for(const [name,value] of stats){const d=el('div','','metric');d.append(el('span',name),el('strong',value));metrics.append(d);}
  $('migration-status').textContent=state.videos.length+' imported posts · '+state.scopeExclusions.length+' scope exclusions · '+state.photoDecisions.length+' historical photo decisions · '+state.legacyJournal.length+' historical placement operations.';
  $('queue-status').textContent=Object.entries(state.videos.reduce((a,v)=>(a[v.status||'unknown']=(a[v.status||'unknown']||0)+1,a),{})).map(([k,v])=>k+': '+v).join(' · ')||'No imported posts yet.';
  $('membership-audit-status').textContent=state.membershipAudit?.summary?JSON.stringify(state.membershipAudit.summary):'No full membership audit yet.';
  const importRun=state.favoritesImport,canResume=!!importRun&&['paused','interrupted','running'].includes(importRun.status);
  $('start-favorites-import').textContent=canResume?'Resume Favorites scan':'Scan all Favorites';
  $('favorites-import-status').textContent=importRun?((importRun.count||0)+' unique Favorites observed · '+(importRun.steps||0)+' scroll steps · '+(importRun.status||'unknown')+(importRun.status==='completed'?' · TikTok did not provide an independently verified total.':'')):'No Favorites scan has been run yet.';
  renderList(false);renderList(true);renderCollections();renderJournal();
}
function filterVideos(review){
  const search=$(review?'review-search':'library-search').value.toLowerCase().trim(),filter=$(review?'review-filter':'library-filter').value;
  return state.videos.filter(v=>{
    if(review){
      if(v.excluded)return false;
      if(filter==='confirmed'){if(!v.confirmed)return false;}
      else if(v.confirmed||v.status==='queued'||v.status==='analyzing')return false;
      if(filter==='authentic'&&!v.authentic)return false;
      if(filter==='needs_content'&&v.status!=='needs_content')return false;
    }else if(filter&&(v.status!==filter&&(filter!=='queued'||v.status!=='analyzing')))return false;
    const c=state.collections.find(x=>x.id===(v.label||v.prediction?.collectionId));
    return !search||[v.id,v.description,v.transcript,v.creator,c?.name,v.legacySuggestion].filter(Boolean).join(' ').toLowerCase().includes(search);
  }).sort((a,b)=>String(b.sourceCheckedAt||b.savedAt||'').localeCompare(String(a.sourceCheckedAt||a.savedAt||''))||a.id.localeCompare(b.id));
}
function renderList(review){
  const name=review?'review':'library',node=$(name+'-rows'),items=filterVideos(review),key=review?'reviewPage':'libraryPage',max=Math.max(0,Math.ceil(items.length/30)-1);
  state[key]=Math.max(0,Math.min(max,state[key]));
  const offset=state[key]*30;
  node.replaceChildren();
  if(!items.length)node.append(el('div',review?'No matching reviewed or analyzed items. Start an analysis from Overview.':'No matching videos. Import your favorites first.','empty'));
  for(const v of items.slice(offset,offset+30))node.append(videoRow(v,review));
  $(name+'-count').textContent=items.length?(offset+1)+'–'+Math.min(offset+30,items.length)+' of '+items.length:'0 items';
  $(name+'-prev').disabled=state.busy||state[key]===0;$(name+'-next').disabled=state.busy||state[key]>=max;
}
function videoRow(v,review){
  const record=el('article','','record'),head=el('div','','record-head'),left=el('div'),c=state.collections.find(x=>x.id===(v.label||v.prediction?.collectionId));
  left.append(el('h3',clean(v.description,180)||'Video '+v.id),el('small',(v.creator?'@'+v.creator+' · ':'')+(v.mediaType||'video')+' · '+v.id+(v.favorite?' · favorite':' · not confirmed as favorite')));
  head.append(left,el('span',labels[v.status]||v.status||'Queued','tag'));record.append(head);
  const p=el('p',c?'Collection: '+c.name+(v.confirmed?' (confirmed)':' (suggested)'):'No collection suggestion');
  record.append(p);
  if(v.prediction){
    const conf=Number.isFinite(v.prediction.confidence)?'Calibration estimate '+Math.floor(100*v.prediction.confidence)+'% (held-out lower bound)':'Uncalibrated ranking; confidence unavailable';
    record.append(el('small',conf+' · '+(v.authentic?'exact native source':'source not verified')));
    if(v.prediction.ranking?.length){
      const ranks=el('div','','rank');for(const r of v.prediction.ranking.slice(0,3)){
        const line=el('div','','rank-row'),bar=el('span','','bar'),i=el('i');i.style.width=Math.max(0,Math.min(100,r.score*100))+'%';bar.append(i);line.append(el('span',r.name),bar,el('span',(r.score*100).toFixed(1)));ranks.append(line);
      }record.append(ranks,el('small','Ranking scores, not confidence percentages.'));
    }
  }
  if(v.legacySuggestion)record.append(el('small','Imported suggestion (unverified): '+v.legacySuggestion));
  if(v.legacyConfidence!=null)record.append(el('small','Historical confidence: '+Math.round(v.legacyConfidence*100)+'% · not a current calibrated score'));
  if(v.excluded)record.append(el('small','Excluded from active scope: '+(v.exclusionReason||'historical user-approved exclusion')));
  if(v.historicalPhotoDecision)record.append(el('small','Historical photo decision preserved · review required before any new action'));
  if(v.manualFrame)record.append(el('small','Manual visible frame captured: '+v.manualFrame.capturedAt+' · SHA-256 '+v.manualFrame.sha256));
  if(v.observedLabel)record.append(el('p','Existing membership observed: '+(state.collections.find(c=>c.id===v.observedLabel)?.name||v.observedLabel)));
  const d=el('details');d.append(el('summary','Evidence & diagnostics'));
  for(const [label,value] of [['Description',v.description],['Transcript ('+(v.transcriptSource||'unknown')+')',v.transcript],['OCR',v.ocr],['Evidence SHA-256',v.sourceHash],['Manual frame metadata',v.manualFrame?JSON.stringify({...v.manualFrame,blob:undefined},null,2):''],['Analysis warnings',(v.analysisIssues||[]).join('\n')],['Historical classification record',v.legacyRecord?JSON.stringify(v.legacyRecord,null,2):''],['Historical photo decision',v.historicalPhotoDecision?JSON.stringify(v.historicalPhotoDecision,null,2):''],['Error',v.error]]){
    if(value)d.append(el('h3',label),el('p',String(value),'excerpt'));
  }
  if(d.children.length===1)d.append(el('p','No evidence captured yet.'));
  record.append(d);
  const actions=el('div','','actions');
  if(videoLink(v.url)?.id===v.id)actions.append(link('Open TikTok post ↗',v.url));
  if(!review&&!v.excluded)actions.append(button('Queue for analysis',()=>withTask('Queue item',async()=>{const old=await get(state.account,'video',v.id);await put(state.account,'video',v.id,{...old,status:'queued',error:''});setNotice('Item queued. Confirmed labels are preserved.');})));
  if(review&&state.collections.length){
    const select=el('select');select.setAttribute('aria-label','Collection for '+v.id);
    const placeholder=el('option','Choose existing collection');placeholder.value='';select.append(placeholder);
    for(const c of state.collections){const o=el('option',c.name);o.value=c.id;select.append(o);}
    select.value=v.label||v.prediction?.collectionId||v.observedLabel||'';
    const confirm=button(v.confirmed?'Save correction':'Confirm collection',()=>withTask('Save review',async()=>{
      const id=select.value;
      if(!state.collections.some(x=>x.id===id))throw Error('Select an existing collection.');
      const current=await get(state.account,'video',v.id);
      if(!current)throw Error('Video no longer exists.');
      const next={...current,label:id,confirmed:true,confirmedAt:new Date().toISOString(),status:'confirmed',prediction:current.prediction?{...current.prediction,automaticEligible:false,confidence:null,modelSignature:null}:null};
      await put(state.account,'video',v.id,next);
      await invalidateModel('New user feedback');
      setNotice(current.authentic?'Confirmed locally. This example may train the next validated model.':'Label saved locally. No authentic evidence yet, so it will not train the model.');
    }),'primary');
    actions.append(select,confirm);
    if(v.confirmed&&v.label){
      actions.append(button('Prepare manual placement',()=>withTask('Prepare placement',async()=>{
        const current=await get(state.account,'video',v.id),target=state.collections.find(x=>x.id===current.label);
        const op=await prepareManual({account:state.account,video:current,collection:target,snapshot:state.inventory,readMembers,legacyJournal:state.legacyJournal});
        if(op.status==='already_present'){setNotice('Already present. No TikTok change is needed.');return;}
        setNotice('Journal reserved. Open the post in TikTok, add it to the exact collection using TikTok, then verify in Activity.');
        goto('activity');
      })));
    }
  }
  record.append(actions);return record;
}
function renderCollections(){
  const node=$('collection-rows');node.replaceChildren();
  if(!state.collections.length){node.append(el('div','No collections. Open Favorites > Collections in TikTok and sync.','empty'));return;}
  for(const c of state.collections){
    const card=el('article','','record'),head=el('div','','record-head'),left=el('div');
    const membership=state.memberships.find(x=>x.id===c.id)?.snapshot;
    left.append(el('h3',c.name),el('small',c.id+' · '+(Number.isSafeInteger(c.count)?c.count+' observed items':'count unknown')));
    head.append(left,el('span',c.verified?'Native identity matched':'Needs verification','tag'));card.append(head);
    if(membership)card.append(el('small','Last membership audit: '+membership.ids.length+' IDs · '+(membership.complete&&membership.ids.length===c.count?'count matched':'count mismatch or incomplete')+' · '+(membership.checkedAt||'time unknown')));
    const desc=el('input');desc.placeholder='Describe the content that belongs here';desc.value=c.description||'';desc.maxLength=500;desc.setAttribute('aria-label','Description for '+c.name);desc.disabled=state.busy;
    const row=el('div','','inline');row.append(desc,button('Save description',()=>withTask('Save collection profile',async()=>{
      const current=await get(state.account,'collection',c.id);if(!current)throw Error('Collection no longer exists');
      await put(state.account,'collection',c.id,{...current,description:clean(desc.value,500),embedding:null,embeddingKey:''});await invalidateModel('Collection profile changed');setNotice('Collection description saved.');
    })));card.append(row);
    const actions=el('div','','actions');
    if(c.url)actions.append(link('Open collection ↗',c.url));
    actions.append(button('Read existing members',()=>withTask('Read collection members',async()=>{
      const snapshot=await readMembers(c.id);
      await put(state.account,'membership',c.id,{snapshot});
      const current=new Map(state.videos.map(v=>[v.id,v]));
      const updates=snapshot.ids.map(id=>({...current.get(id),id,url:current.get(id)?.url||'https://www.tiktok.com/@_/video/'+id,source:current.get(id)?.source||'observed-member',favorite:current.get(id)?.favorite===true,observedLabel:c.id,confirmed:current.get(id)?.confirmed===true,status:current.get(id)?.status||'queued'}));
      await putMany(state.account,'video',updates);
      setNotice('Read '+snapshot.ids.length+' exact members. Existing placement is not treated as a confirmed training label.');
    })));
    card.append(actions);node.append(card);
  }
}
function renderJournal(){
  const node=$('journal-rows');node.replaceChildren();
  if(!state.journal.length&&!state.legacyJournal.length){node.append(el('div','No placement operations recorded.','empty'));}
  for(const j of [...state.journal].sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||'')))){
    const card=el('article','','record'),head=el('div','','record-head'),c=state.collections.find(x=>x.id===j.collectionId),v=state.videos.find(x=>x.id===j.videoId);
    head.append(el('h3',(c?.name||j.collectionId)+' · '+j.videoId),el('span',j.status,'tag'));card.append(head,el('small',j.createdAt||j.source||'Imported history'));
    if(j.error)card.append(el('p',j.error));
    if(['reserved','uncertain'].includes(j.status)){
      card.append(el('p','No automatic retry. Read the current exact collection membership to reconcile this operation.'));
      const actions=el('div','','actions');
      if(c?.url)actions.append(link('Open exact collection ↗',c.url));
      if(v?.url&&videoLink(v.url)?.id===v.id)actions.append(link('Open exact post ↗',v.url));
      actions.append(button('Verify / reconcile read-only',()=>withTask('Verify placement',async()=>{
        const result=await reconcileManual({account:state.account,operationId:j.id,readMembers});
        setNotice(result.status==='verified'?'Exact new membership independently verified.':'Result uncertain. No retry; subsequent operations remain blocked.',result.status!=='verified');
      })));
      card.append(actions);
    }
    node.append(card);
  }
  if(state.legacyJournal.length){
    node.append(el('h3','Previous Organizer history · read-only'));
    const unresolved=j=>['uncertain','reconciled','reserved','uncertain_absent'].includes(j.status);
    for(const j of [...state.legacyJournal].sort((a,b)=>Number(unresolved(b))-Number(unresolved(a))||String(b.verifiedAt||b.reservedAt||'').localeCompare(String(a.verifiedAt||a.reservedAt||''))).slice(0,100)){
      const card=el('article','','record'),head=el('div','','record-head'),ids=(j.videoIds||[]).join(', ');
      head.append(el('h3',(j.collection||'Unknown collection')+' · '+ids),el('span',j.status,'tag'));card.append(head);
      card.append(el('small',(j.reservedAt||'Historical record')+(j.verifiedAt?' · '+j.verifiedAt:'')),el('p','Historical operation. No automatic retry or write is available in this app.'));
      if(j.beforeCount!=null||j.afterCount!=null)card.append(el('small','Previous counts: '+(j.beforeCount??'unknown')+' → '+(j.afterCount??'unknown')));
      if(['uncertain','reconciled','reserved','uncertain_absent'].includes(j.status)){
        const c=state.collections.find(x=>x.name===j.collection),actions=el('div','','actions');
        if(c?.url)actions.append(link('Open exact collection ↗',c.url));
        if(c)actions.append(button('Check current membership (read-only)',()=>withTask('Reconcile historical operation',async()=>{
          const snapshot=await readMembers(c.id);
          const present=(j.videoIds||[]).filter(id=>snapshot.ids.includes(id)),absent=(j.videoIds||[]).filter(id=>!snapshot.ids.includes(id));
          const status=absent.length?'uncertain_absent':'reconciled_present';
          await put(state.account,'legacyJournal',j.id,{...j,status,presentVideoIds:present,absentVideoIds:absent,reconciledAt:new Date().toISOString(),readback:{collectionId:c.id,complete:snapshot.complete,checkedAt:snapshot.checkedAt}});
          setNotice(absent.length?'Historical operation remains quarantined: '+absent.length+' video(s) are absent. No retry is permitted.':'Every video from this historical operation is currently present. It is marked reconciled; no TikTok changes were made.',!!absent.length);
        })));
        card.append(actions);
      }else if(j.status==='reconciled_present')card.append(el('p','Current membership was independently confirmed in the new app. No repeat operation is needed.'));
      node.append(card);
    }
    if(state.legacyJournal.length>100)node.append(el('small','Showing the latest 100 of '+state.legacyJournal.length+' historical operations. Full history is preserved in local backup.'));
  }
  if(state.batchRuns.length){
    node.append(el('h3','Analysis batch history'));
    for(const run of [...state.batchRuns].sort((a,b)=>String(b.startedAt||'').localeCompare(String(a.startedAt||''))).slice(0,20)){
      const card=el('article','','record'),head=el('div','','record-head');
      head.append(el('h3',run.startedAt||'Analysis run'),el('span',run.status||'unknown','tag'));
      card.append(head,el('small',(run.processed||0)+' processed · '+(run.unavailable||0)+' unavailable · '+(run.failed||0)+' failed · limit '+(run.limit||'all')));
      node.append(card);
    }
  }
}
async function invalidateModel(reason){
  await put(state.account,'model','latest',{value:null,invalidatedReason:reason});
  state.model=null;
  const changed=state.videos.filter(v=>v.prediction?.confidence!=null||v.prediction?.automaticEligible||v.status==='suggested').map(v=>({...v,status:v.confirmed?'confirmed':v.status==='suggested'?'review':v.status,prediction:v.prediction?{...v.prediction,confidence:null,automaticEligible:false,modelSignature:null}:null}));
  if(changed.length){
    const current=new Map((await list(state.account,'video')).map(v=>[v.id,v]));
    await putMany(state.account,'video',changed.map(v=>{const old=current.get(v.id);return {...old,status:old.confirmed?'confirmed':old.status==='suggested'?'review':old.status,prediction:old.prediction?{...old.prediction,confidence:null,automaticEligible:false,modelSignature:null}:null};}));
  }
}
async function syncCollections(){
  const snap=await call('inventory');
  if(snap.account!==state.account)throw Error('Collection inventory account mismatch.');
  await put(state.account,'inventory','latest',{snapshot:snap});
  const all=await list(state.account,'collection'),prior=new Map(all.map(c=>[c.id,c]));
  const seen=new Set(),rows=[];
  for(const c of snap.cards||[]){
    if(!validId(c.id)||c.owner!==state.account||typeof c.name!=='string')continue;
    const old=prior.get(c.id),api=snap.api?.find(a=>a.id===c.id&&a.name===c.name&&a.count===c.count);
    rows.push({...old,...c,description:old?.description||'',verified:!!api&&snap.ownProfile===true,active:true});seen.add(c.id);
  }
  for(const c of snap.api||[]){
    if(seen.has(c.id)||!validId(c.id))continue;
    const old=prior.get(c.id);
    rows.push({...old,...c,description:old?.description||'',verified:false,active:true});seen.add(c.id);
  }
  for(const old of all)if(!seen.has(old.id))rows.push({...old,verified:false,active:snap.complete!==true&&old.active!==false});
  await putMany(state.account,'collection',rows);await invalidateModel('Collection inventory refreshed');
  setNotice('Collection sync complete: '+snap.cards.length+' visible cards, '+snap.api.length+' native identities. '+(snap.complete?'Inventory consistent.':'Placement blocked: '+(snap.error||'Incomplete inventory.')),!snap.complete);
}
async function collectFavorites(signal){
  if(!state.tabId)throw Error('Select your existing logged-in TikTok tab first.');
  const tab=await chrome.tabs.get(state.tabId);
  if(!tab.url?.startsWith('https://www.tiktok.com/'))throw Error('The selected tab is no longer on TikTok.');
  const parsed=new URL(tab.url),pageKey=parsed.pathname+parsed.search;
  const previous=await get(state.account,'favoritesImport','current');
  const resumable=previous&&['paused','interrupted','running'].includes(previous.status)&&previous.pageKey===pageKey;
  const started=await call('favoritesStart',{resume:resumable?previous:null});
  if(started.account!==state.account)throw Error('Favorites session account does not match the selected Organizer account.');
  let checkpoint=resumable?{...previous,...started,status:'running',resumedAt:new Date().toISOString()}:{id:'current',account:state.account,status:'running',startedAt:new Date().toISOString(),observedIds:[],count:0,steps:0,idleRounds:0,...started};
  if(!Array.isArray(checkpoint.observedIds))checkpoint.observedIds=[];
  checkpoint.count=checkpoint.observedIds.length;
  await put(state.account,'favoritesImport','current',checkpoint);
  try{
    for(let i=0;i<10000;i++){
      if(signal.aborted)throw signal.reason||Error('Paused by user.');
      const step=await call('favoritesStep',{checkpoint});
      if(step.account!==state.account||step.pageKey!==checkpoint.pageKey)throw Error('Favorites page or account changed during collection.');
      if(step.videos?.length){
        await mergeVideos(state.account,step.videos);
        const known=new Set(checkpoint.observedIds);
        for(const video of step.videos)if(validId(video.id)&&!known.has(video.id)){known.add(video.id);checkpoint.observedIds.push(video.id);}
      }
      checkpoint={...checkpoint,status:'running',count:checkpoint.observedIds.length,steps:checkpoint.steps+1,scrollTop:step.scrollTop,scrollHeight:step.scrollHeight,clientHeight:step.clientHeight,idleRounds:step.idleRounds,visibleCount:step.visibleCount,lastStepAt:step.checkedAt,error:''};
      await put(state.account,'favoritesImport','current',checkpoint);
      progress({message:'Collected '+checkpoint.count+' unique Favorites · '+checkpoint.steps+' scroll steps'+(step.atBottom?' · checking end of list':''),progress:step.done?100:undefined});
      if(step.done){
        checkpoint={...checkpoint,status:'completed',completedAt:new Date().toISOString(),completionBasis:'visible-list-exhausted-after-three-stable-end-checks'};
        await put(state.account,'favoritesImport','current',checkpoint);
        setNotice('Collected '+checkpoint.count+' unique Favorites. The visible list reached a stable end. TikTok provides no verified total here, so absolute completeness cannot be independently proven. You can now analyze the imported items.');
        return;
      }
    }
    throw Error('Favorites scan reached the 10,000-step safety limit. Its checkpoint was saved and can be resumed.');
  }catch(error){
    const paused=signal.aborted;
    checkpoint={...checkpoint,status:paused?'paused':'interrupted',updatedAt:new Date().toISOString(),error:paused?'':errorText(error)};
    await put(state.account,'favoritesImport','current',checkpoint);
    if(paused){setNotice('Favorites scan paused safely after '+checkpoint.count+' unique videos. Select the same Favorites tab and choose Resume Favorites scan.');return;}
    throw error;
  }
}
async function auditAllCollections(signal){
  const inv=inventoryStatus(state.inventory,state.account);
  if(!inv.ok)throw Error('Sync a complete, recent own-account collection inventory first: '+inv.reason);
  if(!state.collections.length||state.collections.length>100)throw Error('No supported collection inventory or more than 100 collections.');
  const first=state.collections.find(c=>c.url);
  if(!first)throw Error('No exact collection page URL available. Sync collections again.');
  if(!state.tabId)throw Error('Select your authenticated TikTok tab first.');
  const tabId=state.tabId,original=await chrome.tabs.get(tabId);
  if(!original.url?.startsWith('https://www.tiktok.com/'))throw Error('Selected tab is no longer on TikTok.');
  let navigated=false;
  try{
    if(!collectionLink(original.url)||collectionLink(original.url).owner!==state.account){
      progress({message:'Opening one existing collection in the selected TikTok tab'});
      await navigateTabAndWait(tabId,first.url,signal);navigated=true;
    }
    let owner=null,lastAccountInfo=null;
    for(let i=0;i<20&&!owner;i++){
      if(signal.aborted)throw signal.reason;
      const r=await call('account',{},tabId);lastAccountInfo=r;owner=r.owner;
      if(!owner)await new Promise(r=>setTimeout(r,500));
    }
    if(owner!==state.account){const info=await chrome.tabs.get(tabId);throw Error('Selected TikTok tab did not authenticate as the chosen own account. '+JSON.stringify({owner,lastAccountInfo,url:info.url,status:info.status}));}
    let total=0,complete=0;
    for(let i=0;i<state.collections.length;i++){
      if(signal.aborted)throw signal.reason;
      const c=state.collections[i];
      progress({message:'Auditing '+(i+1)+' / '+state.collections.length+' · '+c.name,progress:100*i/state.collections.length});
      const snapshot=await call('auditMembers',{collectionId:c.id,name:c.name,count:c.count},tabId);
      if(snapshot.account!==state.account||snapshot.collectionId!==c.id||snapshot.complete!==true||snapshot.ids.length!==c.count)throw Error('Independent membership verification failed for '+c.name);
      await put(state.account,'membership',c.id,{snapshot});
      total+=snapshot.ids.length;complete++;
    }
    const memberships=await list(state.account,'membership'),ids=new Set(),all=[];
    for(const row of memberships){if(!state.collections.some(c=>c.id===row.id)||row.snapshot?.complete!==true)continue;for(const id of row.snapshot.ids){ids.add(id);all.push(id);}}
    const favoriteIds=new Set(state.videos.filter(v=>v.favorite&&!v.excluded).map(v=>v.id));
    const summary={collectionsAudited:complete,collectionsExpected:state.collections.length,totalMemberships:all.length,uniqueVideoIds:ids.size,duplicateMemberships:all.length-ids.size,importedFavorites:favoriteIds.size,unassignedImportedFavorites:favoriteIds.size?[...favoriteIds].filter(id=>!ids.has(id)).length:null,membershipsNotInFavoriteExport:favoriteIds.size?[...ids].filter(id=>!favoriteIds.has(id)).length:null,checkedAt:new Date().toISOString(),complete:complete===state.collections.length};
    await put(state.account,'membershipAudit','latest',{summary});
    await reload();
    setNotice('Read-only audit complete: '+complete+' / '+state.collections.length+' collections, '+total+' memberships, '+ids.size+' unique IDs, '+(all.length-ids.size)+' duplicate memberships. No TikTok changes were made.');
  }finally{if(navigated&&original.url)await navigateTabAndWait(tabId,original.url,null).catch(()=>{});}
}
async function prepareProfiles(models,signal){
  if(state.collections.length<2)throw Error('Sync at least two existing collections first.');
  if(state.collections.length>200)throw Error('This preview supports at most 200 collections per account.');
  const profiles=[];
  for(let i=0;i<state.collections.length;i++){
    if(signal.aborted)throw signal.reason;
    const c=state.collections[i],profile=c.name+(c.description?' : '+c.description:''),key=TEXT_KEY+':'+await sha256(profile);
    let embedding=c.embedding;
    if(!Array.isArray(embedding)||c.embeddingKey!==key){
      progress({message:'Preparing collection '+(i+1)+' / '+state.collections.length+' · '+c.name,progress:100*i/state.collections.length});
      embedding=await models.text(profile,'passage');
      await put(state.account,'collection',c.id,{...c,embedding,embeddingKey:key});
    }
    profiles.push({...c,embedding,embeddingKey:key});
  }
  return profiles;
}
async function runAnalysis(signal){
  const allQueued=state.videos.filter(v=>!v.excluded&&['queued','analyzing'].includes(v.status));
  const limit=state.settings.batchLimit==='all'?allQueued.length:Math.max(1,Math.min(500,Number(state.settings.batchLimit)||10));
  const queue=allQueued.slice(0,limit);
  if(!queue.length){setNotice('No queued active posts. Import the old Organizer data or queue items from Library.');return;}
  const runId=crypto.randomUUID(),startedAt=new Date().toISOString();
  const run={id:runId,status:'running',startedAt,limit:state.settings.batchLimit,queued:queue.length,processed:0,analyzed:0,unavailable:0,failed:0};
  await put(state.account,'batchRun',runId,run);
  const models=localModels();let profiles;
  try{profiles=await prepareProfiles(models,signal);}catch(e){
    await put(state.account,'batchRun',runId,{...run,status:signal.aborted?'paused':'stopped',processed:0,analyzed:0,unavailable:0,failed:0,finishedAt:new Date().toISOString(),error:errorText(e)});
    throw e;
  }
  const signature=await modelSignature(profiles,state.videos);
  let analyzed=0,unavailable=0,failed=0,processed=0;
  for(const v of queue){
    if(signal.aborted||state.stop)break;
    const original=await get(state.account,'video',v.id);
    await put(state.account,'video',v.id,{...original,status:'analyzing',error:''});
    progress({message:'Capturing exact source '+(processed+1)+' / '+queue.length+' · '+v.id,progress:100*processed/queue.length});
    let source;
    try{source=await call('evidence',{id:v.id});if(source?.id!==v.id||!source.authentic)throw Error('Exact source identity did not match.');}
    catch(e){
      if(signal.aborted){await put(state.account,'video',v.id,{...original,status:'queued'});break;}
      await put(state.account,'video',v.id,{...original,status:'needs_content',error:errorText(e)});
      unavailable++;processed++;
      await put(state.account,'batchRun',runId,{...run,status:'running',processed,analyzed,unavailable,failed,updatedAt:new Date().toISOString()});
      if(/own TikTok profile|account|HTTP (?:401|403|429)|no longer on TikTok/i.test(errorText(e))){setNotice('Analysis stopped: '+errorText(e),true);break;}
      await new Promise(r=>setTimeout(r,Number(state.settings.intervalSeconds||1)*1000));continue;
    }
    try{
      const data=await analyzeEvidence({...source,manualFrame:original.manualFrame},profiles,state.settings,models,signal,progress);
      if(signal.aborted)throw signal.reason;
      const next={...original,...data,url:videoLink(source.resolvedUrl)?.url||original.url,processedAt:new Date().toISOString(),error:''};
      const prediction=predict(next,profiles,state.videos,state.model,signature);
      const status=next.confirmed?'confirmed':!evidenceText(next)&&!Object.keys(next.visual||{}).length?'needs_content':prediction.automaticEligible?'suggested':'review';
      await put(state.account,'video',v.id,{...next,prediction,status});
      analyzed++;processed++;
      // A changed confirmed example invalidates the previously validated model.
      if(next.confirmed&&original.sourceHash!==next.sourceHash){await reload(false);await invalidateModel('Confirmed source changed');}
    }catch(e){
      if(signal.aborted||state.stop){await put(state.account,'video',v.id,{...original,status:'queued'});break;}
      await put(state.account,'video',v.id,{...original,status:'error',error:errorText(e)});failed++;
      processed++;await put(state.account,'batchRun',runId,{...run,status:'stopped',processed,analyzed,unavailable,failed,updatedAt:new Date().toISOString()});
      setNotice('Analysis stopped after a local model error: '+errorText(e),true);break;
    }
    await put(state.account,'batchRun',runId,{...run,status:'running',processed,analyzed,unavailable,failed,updatedAt:new Date().toISOString()});
    if(analyzed%5===0)await reload();
    if(processed<queue.length)await new Promise(r=>setTimeout(r,Number(state.settings.intervalSeconds||1)*1000));
  }
  await reload();
  const status=signal.aborted||state.stop?'paused':failed?'stopped':processed>=queue.length?'completed':'interrupted';
  await put(state.account,'batchRun',runId,{...run,status,processed,analyzed,unavailable,failed,finishedAt:new Date().toISOString()});
  await reload();
  if(!$('notice').classList.contains('error'))setNotice((status==='paused'?'Paused. ':status==='completed'?'Batch finished. ':'Batch stopped. ')+analyzed+' analyzed, '+unavailable+' unavailable, '+failed+' failed. '+(allQueued.length-processed)+' active items remain queued. Progress is saved after every item.');
}
async function train(signal){
  const models=localModels(),profiles=await prepareProfiles(models,signal),signature=await modelSignature(profiles,state.videos),analysisKey=await analysisKeyFor(profiles,state.settings);
  progress({message:'Evaluating grouped training, tuning, calibration and independent test sets'});
  const model=validateModel(state.videos.filter(v=>!v.excluded),profiles,signature,analysisKey);
  await put(state.account,'model','latest',{value:model});
  const updated=state.videos.filter(v=>!v.excluded&&v.authentic&&!v.confirmed&&v.prediction).map(v=>{
    const prediction=predict(v,profiles,state.videos,model,signature);
    return {...v,prediction,status:prediction.automaticEligible?'suggested':'review'};
  });
  await putMany(state.account,'video',updated);
  setNotice(model.passed?'Validated classifier saved locally. Automatic placement remains locked in this preview.':'Validation did not meet the minimum confidence, precision or test sample size. Suggestions remain review-only.');
}
async function readJson(file){
  if(!file)throw Error('Select a JSON file.');
  if(file.size>80*1024*1024)throw Error('JSON exceeds the 80 MB preview limit.');
  return JSON.parse(await file.text());
}
async function importMigrationFiles(files){
  if(!files?.length)throw Error('Select one or more previous Organizer JSON files.');
  const summary={legacyVideos:0,backups:0,exclusions:0,photos:0,operations:0,legacyMemberships:0,exceptions:0};
  let exclusions=null,photos=null,journal=null;
  for(const file of files){
    if(/\.zip$/i.test(file.name))throw Error('TikTok Favorites are collected directly from your logged-in browser tab. ZIP exports are no longer used.');
    const data=await readJson(file);
    if(data?.Activity||data?.['Likes and Favorites'])throw Error('TikTok Favorites are collected directly from your logged-in browser tab. Export uploads are no longer used.');
    if(data?.schema==='user-approved-scope-exclusions-v1'){
      const parsed=parseScopeExclusions(data);
      exclusions=exclusions?{...parsed,records:[...exclusions.records,...parsed.records]}:parsed;
      continue;
    }
    if(data?.scope&&String(data.scope).toLowerCase().includes('photo')&&Array.isArray(data.rows)){
      const parsed=parsePhotoDecisionPlan(data);
      photos=photos?{...parsed,rows:[...photos.rows,...parsed.rows]}:parsed;
      continue;
    }
    if(data?.operations&&typeof data.operations==='object'){
      journal=parseLegacyJournal(data);
      continue;
    }
    if(data?.schema===1&&Array.isArray(data.records)){
      await importBackup(state.account,data);summary.backups++;continue;
    }
    const legacy=parseLegacy(data);
    if(!legacy.length)throw Error('Unsupported or empty file: '+file.name);
    summary.legacyVideos+=await mergeVideos(state.account,legacy);
  }
  const saved=await importHistorical(state.account,{exclusions,photos,journal});
  Object.assign(summary,saved);
  summary.exclusions=saved.excluded;
  await invalidateModel('Historical data imported');
  return summary;
}
function download(name,data,type='application/json'){
  const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function csvCell(value){let text=String(value??'');if(/^[=+\-@\t\r]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"';}
async function handleModelTest(all,signal){
  const models=localModels(),rows=[];
  const emb=await models.text('A tutorial explaining how to write Python software');if(!emb.length)throw Error('Empty embedding');rows.push('Text: '+emb.length+' dimensions');
  if(all){
    const canvas=document.createElement('canvas');canvas.width=640;canvas.height=200;
    const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,640,200);ctx.fillStyle='black';ctx.font='bold 54px Arial';ctx.fillText('LOCAL OCR TEST',30,110);
    const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));
    if(signal.aborted)throw signal.reason;
    const ocr=await models.ocr(blob);rows.push('OCR: '+ocr);
    const vision=await models.vision(blob,['text on a white page','a dog outdoors']);rows.push('Vision: '+vision.map(x=>x.label+' '+Math.round(x.score*100)).join(', '));
    const synthetic=new Float32Array(16000);
    const speech=await models.speech(synthetic);rows.push(speech?'Speech: local Whisper returned text (smoke test only)':'Speech: near-silent input correctly suppressed');
  }
  $('model-test-result').textContent=rows.join(' · ');setNotice('Local model smoke test completed. This is not a classification accuracy benchmark.');
}
const bind=(id,fn)=>$(id).addEventListener('click',fn);
const analysisClick=async()=>{
  if(state.busy)return;
  if(!state.account){setNotice('Choose your account first.',true);goto('overview');return;}
  if(!await permissions()){setNotice('Model/media access was not granted. No analysis started.',true);return;}
  await withTask('Analyze saved items',runAnalysis);
};
const trainClick=async()=>{if(!state.account||state.busy)return; if(await permissions({media:false}))await withTask('Train and validate personal model',train);};
for(const b of document.querySelectorAll('[data-page],[data-goto]'))b.addEventListener('click',()=>goto(b.dataset.page||b.dataset.goto));
bind('start',analysisClick);bind('start-library',analysisClick);bind('validate-model',trainClick);
  bind('pause',()=>{state.stop=true;state.controller?.abort(Error('Paused by user'));state.models?.stop(Error('Paused by user'));progress({message:'Pausing safely. The current operation will save its checkpoint.'});$('pause').disabled=true;});
bind('open-tiktok',()=>chrome.tabs.create({url:'https://www.tiktok.com/'}).then(t=>{state.tabId=t.id;return tabs();}).catch(e=>setNotice(errorText(e),true)));
bind('refresh-tabs',()=>tabs().catch(e=>setNotice(errorText(e),true)));
$('tab-select').addEventListener('change',()=>{state.tabId=Number($('tab-select').value)||null;});
bind('detect-account',()=>withTask('Detect TikTok account',async()=>{const r=await call('account');if(!r.owner)throw Error('Own profile navigation control not recognized. Enter your username and open your own TikTok profile.');$('account-input').value=r.owner;setNotice('Detected @'+r.owner+'. Click Use account to confirm.');},{account:false}));
bind('save-account',()=>{if(!state.busy)setAccount($('account-input').value).then(()=>setNotice('Account selected.')).catch(e=>setNotice(errorText(e),true));});
for(const id of ['sync-collections','sync-collections-alt'])bind(id,()=>withTask('Sync existing collections',syncCollections));
bind('audit-all-collections',()=>withTask('Audit all collection memberships',auditAllCollections));
bind('export-membership-audit',()=>withTask('Export collection membership audit',async()=>{
  if(!state.membershipAudit?.summary)throw Error('Run the full read-only membership audit first.');
  const collections=state.memberships.map(x=>({collectionId:x.id,name:state.collections.find(c=>c.id===x.id)?.name||'',count:x.snapshot?.ids?.length??null,complete:x.snapshot?.complete===true,checkedAt:x.snapshot?.checkedAt,videoIds:x.snapshot?.ids||[]}));
  download('tiktok-membership-audit-'+state.account+'.json',JSON.stringify({account:state.account,summary:state.membershipAudit.summary,collections},null,2));
  setNotice('Membership audit exported locally. Keep the file private.');
}));
bind('probe-tiktok-page',()=>withTask('Inspect selected TikTok page',async()=>{
  const r=await call('account');
  if(r.owner!==state.account)throw Error('The selected tab is not authenticated as the chosen own account.');
  setNotice('Selected TikTok tab verified for @'+r.owner+' · '+r.page+'. Read-only inspection only.');
}));
bind('start-favorites-import',()=>withTask('Collect TikTok Favorites',collectFavorites));
$('legacy-file').addEventListener('change',()=>{const i=$('legacy-file'),f=i.files[0];i.value='';if(!f)return;withTask('Import legacy suggestions',async()=>{const r=parseLegacy(await readJson(f));if(!r.length)throw Error('No valid legacy video records found.');await mergeVideos(state.account,r);setNotice(r.length+' legacy records imported as unverified suggestions.');});});
$('migration-files').addEventListener('change',()=>{
  const input=$('migration-files'),files=[...input.files];input.value='';if(!files.length)return;
  withTask('Migrate previous Organizer data',async()=>{
    const r=await importMigrationFiles(files);
    setNotice('Migration complete. '+r.legacyVideos+' historical video records, '+r.exclusions+' exclusions, '+r.photos+' photo decisions, '+r.operations+' historical operations and '+r.legacyMemberships+' previous membership records imported. Historical classifications remain unverified.');
  });
});
$('backup-file').addEventListener('change',()=>{const i=$('backup-file'),f=i.files[0];i.value='';if(!f)return;withTask('Restore review-only backup',async()=>{await importBackup(state.account,await readJson(f));await invalidateModel('Backup imported');setNotice('Backup imported conservatively. Existing data was preserved; restored labels require fresh review.');});});
bind('queue-active',()=>withTask('Queue active scope',async()=>{
  const rows=state.videos.filter(v=>!v.excluded&&!v.confirmed&&!v.authentic).map(v=>({...v,status:'queued',error:''}));
  if(!rows.length)throw Error('No unprocessed active posts to queue.');
  await putMany(state.account,'video',rows);setNotice(rows.length+' active posts queued. Six excluded items, if imported, remain untouched.');
}));
bind('recover-interrupted',()=>withTask('Recover interrupted analysis',async()=>{
  const rows=state.videos.filter(v=>v.status==='analyzing').map(v=>({...v,status:'queued'}));
  const runs=state.batchRuns.filter(x=>x.status==='running');
  await putMany(state.account,'video',rows);
  for(const r of runs)await put(state.account,'batchRun',r.id,{...r,status:'interrupted',finishedAt:new Date().toISOString()});
  setNotice(rows.length+' interrupted posts returned to the queue. No TikTok operation was retried.');
}));
bind('retry-errors',()=>withTask('Queue failed analyses',async()=>{
  const rows=state.videos.filter(v=>!v.excluded&&v.status==='error').map(v=>({...v,status:'queued',error:''}));
  await putMany(state.account,'video',rows);setNotice(rows.length+' failed analyses queued. This does not retry TikTok writes.');
}));
bind('retry-missing',()=>withTask('Queue missing content',async()=>{
  const rows=state.videos.filter(v=>!v.excluded&&v.status==='needs_content').map(v=>({...v,status:'queued',error:''}));
  await putMany(state.account,'video',rows);setNotice(rows.length+' posts with missing content queued for a fresh read-only check.');
}));
bind('export-native-evidence',async()=>{
  if(state.busy)return;
  if(!state.account){setNotice('Choose your TikTok account first.',true);goto('overview');return;}
  if(!await permissions({models:false,media:true})){setNotice('TikTok media access was not granted. No evidence was downloaded.',true);return;}
  await withTask('Export native source evidence',async signal=>{
    const ids=[...new Set($('native-evidence-ids').value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean))];
    if(!ids.length||ids.length>10||ids.some(x=>!validId(x)))throw Error('Enter 1 to 10 numeric TikTok IDs, one per line.');
    const rows=[];
    for(let i=0;i<ids.length;i++){
      if(signal.aborted)throw signal.reason;
      const local=await get(state.account,'video',ids[i]);
      if(!local||local.excluded)throw Error('Post '+ids[i]+' is not in the active local scope.');
      progress({message:'Reading authentic source '+(i+1)+' / '+ids.length,progress:100*i/ids.length});
      const source=await call('evidence',{id:ids[i]});
      if(source.id!==ids[i]||!source.authentic)throw Error('TikTok source identity mismatch for '+ids[i]);
      const captured=await captureNativeEvidence(source,signal,progress);
      if(local.manualFrame?.blob instanceof Blob){
        const bytes=new Uint8Array(await local.manualFrame.blob.arrayBuffer());
        captured.manualFrame={name:'manual-frame.jpg',mime:'image/jpeg',sha256:local.manualFrame.sha256||await sha256(bytes),bytes,capturedAt:local.manualFrame.capturedAt};
      }
      rows.push(captured);
    }
    const archive=createEvidenceArchive(rows);
    download('tiktok-native-evidence-'+state.account+'.zip',archive,'application/zip');
    setNotice('Exported native evidence for '+rows.length+' posts. Original photo slides, caption text and SHA-256 hashes are included where available. Signed CDN URLs are not exported.');
  });
});
for(const name of ['library','review']){
  for(const suffix of ['search','filter'])$(name+'-'+suffix).addEventListener(suffix==='search'?'input':'change',()=>{state[name+'Page']=0;renderList(name==='review');});
  bind(name+'-prev',()=>{state[name+'Page']--;renderList(name==='review');});bind(name+'-next',()=>{state[name+'Page']++;renderList(name==='review');});
}
bind('save-settings',()=>{
  const next=Object.fromEntries(['ocr','vision','speech','deep'].map(k=>[k,$('setting-'+k).checked]));next.device=$('setting-device').value;
  next.batchLimit=$('setting-batch-limit').value;next.intervalSeconds=Number($('setting-interval').value);
  withTask('Save local settings',async()=>{await put(state.account,'setting','preferences',{value:next});await invalidateModel('Analysis settings changed');setNotice('Settings saved. Reanalyze confirmed examples using the same mode before validating again.');});
});
bind('export-backup',()=>withTask('Export local backup',async()=>{const data=await exportAccount(state.account);download('organizer-backup-'+state.account+'.json',JSON.stringify(data,null,2));setNotice('Backup downloaded locally. Keep it private.');}));
bind('delete-account-data',()=>{
  if(state.busy)return;
  if(!state.account){setNotice('Choose the TikTok account whose local data you want to delete.',true);return;}
  deleteTarget=state.account;
  $('delete-account-name').textContent='@'+deleteTarget;
  $('delete-confirmation').showModal();
});
bind('cancel-delete',()=>{
  deleteTarget=null;
  $('delete-confirmation').close();
});
bind('confirm-delete',()=>{
  if(state.busy)return;
  const target=deleteTarget;
  deleteTarget=null;
  $('delete-confirmation').close();
  if(!target||target!==state.account){setNotice('The selected account changed. Reopen the deletion dialog and confirm again.',true);return;}
  withTask('Delete local account data',async()=>{
    await deleteAccountData(target);
    await chrome.storage.local.remove('activeAccount');
    state.account='';state.videos=[];state.collections=[];state.journal=[];state.legacyJournal=[];state.legacyMemberships=[];state.legacyExceptions=[];state.scopeExclusions=[];state.photoDecisions=[];state.memberships=[];state.batchRuns=[];state.legacyAudit=null;state.membershipAudit=null;state.favoritesImport=null;state.inventory=null;state.model=null;state.settings={...DEFAULT};
    $('account-input').value='';$('tab-select').value='';
    setNotice('Deleted all local Saved Organizer data for @'+target+'. TikTok was not changed. Downloaded backups and other exported files are not affected.');
  });
});
bind('export-results',()=>withTask('Export review CSV',async()=>{
  const rows=[['video_id','url','status','collection','confirmed','confidence','description','transcript','ocr','source_hash']];
  for(const v of state.videos){const c=state.collections.find(x=>x.id===(v.label||v.prediction?.collectionId));rows.push([v.id,v.url,v.status,c?.name||'',!!v.confirmed,v.prediction?.confidence??'',v.description,v.transcript,v.ocr,v.sourceHash]);}
  download('organizer-review-'+state.account+'.csv','\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv');setNotice('Review CSV downloaded locally. Keep it private.');
}));
for(const [id,all] of [['test-text',false],['test-all',true]])bind(id,async()=>{
  if(state.busy)return;if(!await permissions({media:false})){setNotice('Model downloads were not permitted.',true);return;}
  await withTask('Test local AI models',signal=>handleModelTest(all,signal),{account:false});
});
$('build-info').textContent='Version '+chrome.runtime.getManifest().version+' · '+VERSION+' · '+Object.values(MODELS).map(m=>m.label).join(' / ');
(async()=>{
  const s=await chrome.storage.local.get('activeAccount');
  if(validOwner(s.activeAccount))await setAccount(s.activeAccount);else render();
  await tabs();
})().catch(e=>setNotice(errorText(e),true));

