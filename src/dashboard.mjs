import {ownerKey,validOwner,validId,videoLink,collectionLink,parseLegacy,parseScopeExclusions,parsePhotoDecisionPlan,parseLegacyJournal,inventoryStatus,evidenceText,sha256,modelSignature,validateModel,predict,MIN_CONFIDENCE,clean,favoritesCompletion,favoritesPassSummary,usableFavoritesScan,directlyObservedIds,cumulativeFavorites,recoverySummary,recoveryCandidates,discoveryRows,completePhotoEvidence,cosine} from './core.mjs';
import {list,get,put,putMany,mergeVideos,reconcileFavorites,exportAccount,deleteAccountData,importBackup,importHistorical,commitAnalyzedVideo,importArchiveAnalysis} from './db.mjs';
import {LocalModels,analyzeEvidence,captureNativeEvidence,analysisKeyFor,previewMedia} from './model-client.mjs';
import {MODELS,MODEL_ORIGINS,MEDIA_ORIGINS,TEXT_KEY,VERSION} from './models.mjs';
import {prepareManual,reconcileManual} from './placement.mjs';
import {createEvidenceArchive} from './archive.mjs';
import {tr,initializeLanguage} from './i18n.mjs';
import {makeBenchmark,recordBenchmarkDecision,summarizeBenchmark,collectBlindLabels} from './benchmark.mjs';
import {membershipSnapshotMatches,membershipRetryTargets,incompleteAnalysis,pendingAnalysis,invalidatePrediction,applyNativeFavoriteCheck,completeSourceAnalysis,reviewedTrainingExample,mergeAnalyzedSource,isSourceAccessBlock,isSystemicModelError} from './core.mjs';
const APP='tiktok-organizer-local-v1';
const DEFAULT={ocr:true,vision:true,speech:true,deep:false,strategy:'adaptive',device:'wasm',batchLimit:'10',intervalSeconds:1};
const $=id=>document.getElementById(id);
const state={account:'',settings:{...DEFAULT},videos:[],collections:[],journal:[],legacyJournal:[],legacyMemberships:[],legacyExceptions:[],scopeExclusions:[],photoDecisions:[],memberships:[],batchRuns:[],legacyAudit:null,membershipAudit:null,favoritesImport:null,inventory:null,model:null,busy:false,stop:false,controller:null,tabId:null,page:'overview',libraryPage:0,reviewPage:0,models:null,selectedIds:new Set()};
let deleteTarget=null,benchmark=null,benchmarkRuns=[],syncSchedule=null;
let archivedByVideo=new Map();
let previewState=null,previewUrl=null;
const query=new URLSearchParams(location.search),runnerJob=query.get('job'),channel=new BroadcastChannel('saved-organizer-local-progress');
const labels={queued:'Queued',analyzing:'Interrupted analysis',review:'Needs review',suggested:'Eligible suggestion',needs_content:'Missing content',error:'Analysis error',confirmed:'Confirmed',excluded:'Excluded'};
const el=(tag,text='',cls='')=>{const x=document.createElement(tag);if(text!==''&&text!=null)x.textContent=String(text);if(cls)x.className=cls;return x;};
const button=(text,action,cls='secondary')=>{const x=el('button',tr(text),cls);x.addEventListener('click',action);x.disabled=state.busy;return x;};
const link=(text,url)=>{const a=el('a',tr(text));a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;};
const errorText=e=>String(e?.message||e).slice(0,500);
const setNotice=(text,error=false)=>{const n=$('notice');n.hidden=!text;n.textContent=tr(text);n.classList.toggle('error',error);};
const progress=(data={})=>{$('busy-detail').textContent=String(data.message||'');if(Number.isFinite(data.progress))$('busy-progress').value=Math.max(0,Math.min(100,data.progress));else $('busy-progress').removeAttribute('value');if(runnerJob&&state.account)channel.postMessage({account:state.account,type:'progress',message:String(data.message||'').slice(0,300)});};
channel.onmessage=({data})=>{if(runnerJob||data?.account!==state.account)return;if(data.type==='progress')$('runner-status').textContent='Processing window: '+data.message;else if(data.type==='done'){$('runner-status').textContent='Processing window stopped. Saved progress is available.';if(!state.busy)reload().catch(()=>{});}};
function goto(page){
  if(!['overview','library','review','collections','activity','settings'].includes(page))return;
  state.page=page;
  for(const s of document.querySelectorAll('.page'))s.hidden=s.id!=='page-'+page;
  for(const b of document.querySelectorAll('[data-page]')){if(b.dataset.page===page)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}
  $('page-title').textContent=tr(page[0].toUpperCase()+page.slice(1));
  render();window.scrollTo({top:0});
}
function requireAccount(){if(!state.account)throw Error('Choose your TikTok account in Overview first.');return state.account;}
function busyUI(active,title='Working'){
  state.busy=active;$('busy-panel').hidden=!active;$('busy-title').textContent=tr(title);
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
  finally{state.models?.stop();state.models=null;busyUI(false);if(state.account)await reload().catch(e=>setNotice(errorText(e),true));else render();if(runnerJob&&state.account)channel.postMessage({account:state.account,type:'done'});}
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
  selected.replaceChildren(el('option',tr(results.length?'Choose a TikTok tab':'No TikTok tab open')));
  selected.firstChild.value='';
  for(const t of results){const option=el('option',String(t.title||'TikTok').slice(0,80)+' · '+new URL(t.url).pathname);option.value=String(t.id);selected.append(option);}
  if(results.some(t=>t.id===old))selected.value=String(old);else if(results.length===1)selected.value=String(results[0].id);else if(state.account){const matches=results.filter(t=>new URL(t.url).pathname.replace(/\/$/,'')==='/@'+state.account);if(matches.length===1)selected.value=String(matches[0].id);}
  state.tabId=Number(selected.value)||null;
  if(state.tabId&&!state.account&&!$('account-input').value){try{const info=await call('account');if(validOwner(info.owner))$('account-input').value=info.owner;}catch{}}
  render();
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
  const same=raw=>{if(raw===url)return true;const a=collectionLink(raw),b=collectionLink(url);return !!a&&!!b&&a.id===b.id&&a.owner===b.owner&&a.slug===b.slug;};
  const current=await chrome.tabs.get(tabId);if(same(current.url)&&current.status==='complete')return;
  await new Promise((resolve,reject)=>{
    let done=false,timer;
    const finish=e=>{if(done)return;done=true;clearTimeout(timer);chrome.tabs.onUpdated.removeListener(listener);signal?.removeEventListener('abort',abort);e?reject(e):resolve();};
    const listener=(id,change,tab)=>{if(id===tabId&&same(tab?.url)&&change.status==='complete')finish();};
    const abort=()=>finish(signal.reason||Error('Cancelled'));
    timer=setTimeout(()=>finish(Error('TikTok navigation timed out.')),timeout);
    chrome.tabs.onUpdated.addListener(listener);signal?.addEventListener('abort',abort,{once:true});
    chrome.tabs.update(tabId,{url}).then(tab=>{if(same(tab.url)&&tab.status==='complete')finish();},finish);
    if(signal?.aborted)abort();
  });
}
async function readMembers(collectionId){
  const c=state.collections.find(x=>x.id===collectionId);if(!c)throw Error('Collection not in local inventory');
  return call('members',{collectionId},await collectionTab(c));
}
async function setAccount(account){
  const a=ownerKey(account);if(!validOwner(a))throw Error('Enter a valid TikTok username.');
  if(a!==state.account)state.selectedIds.clear();
  state.account=a;$('account-input').value=a;
  await chrome.storage.local.set({activeAccount:a});
  state.libraryPage=state.reviewPage=0;
  await reload();
}
async function reload(redraw=true){
  if(!state.account)return;
  const a=state.account;
  const [v,c,j,inv,model,settings,legacyJournal,legacyMemberships,legacyExceptions,scopeExclusions,photoDecisions,memberships,batchRuns,legacyAudit,membershipAudit,favoritesImport,benchmarks,archived]=await Promise.all([
    list(a,'video'),list(a,'collection'),list(a,'journal'),get(a,'inventory','latest'),get(a,'model','latest'),get(a,'setting','preferences'),
    list(a,'legacyJournal'),list(a,'legacyMembership'),list(a,'legacyException'),list(a,'scopeExclusion'),list(a,'photoDecision'),list(a,'membership'),list(a,'batchRun'),get(a,'legacyAudit','current'),get(a,'membershipAudit','latest'),get(a,'favoritesImport','current'),list(a,'benchmark'),list(a,'archiveAnalysis')
  ]);
  state.videos=v;state.collections=c.filter(x=>x.active!==false).sort((a,b)=>a.name.localeCompare(b.name));state.journal=j;state.legacyJournal=legacyJournal;state.legacyMemberships=legacyMemberships;state.legacyExceptions=legacyExceptions;state.scopeExclusions=scopeExclusions;state.photoDecisions=photoDecisions;state.memberships=memberships;state.batchRuns=batchRuns;state.legacyAudit=legacyAudit||null;state.membershipAudit=membershipAudit||null;state.favoritesImport=favoritesImport||null;state.inventory=inv?.snapshot||null;state.model=model?.value||null;state.settings={...DEFAULT,...(settings?.value||{})};
  benchmarkRuns=benchmarks.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));benchmark=benchmarkRuns[0]||null;
  state.analysisKey=await analysisKeyFor(state.collections,state.settings);
  // Keep the stored model and historical predictions intact, but do not
  // display or reuse calibration from an incompatible analysis version.
  if(state.model&&(state.model.validationVersion!==3||state.model.analysisKey!==state.analysisKey))state.model=null;
  archivedByVideo=new Map();for(const r of archived){const rows=archivedByVideo.get(r.videoId)||[];rows.push(r);archivedByVideo.set(r.videoId,rows);}
  syncSchedule=(await chrome.storage.local.get('favoritesSyncSchedule')).favoritesSyncSchedule||null;
  if(redraw){updateSettings();render();}
}
function updateSettings(){
  for(const k of ['ocr','vision','speech','deep'])$('setting-'+k).checked=!!state.settings[k];
  $('setting-device').value=state.settings.device;
  $('setting-strategy').value=state.settings.strategy||'adaptive';
  $('setting-batch-limit').value=String(state.settings.batchLimit??'all');
  $('setting-interval').value=String(state.settings.intervalSeconds??1);
}
function invMessage(){
  if(!state.account)return 'Choose your TikTok account first.';
  if(!state.inventory)return 'No collection inventory yet. Sync from your own TikTok profile.';
  const i=state.inventory,g=inventoryStatus(i,state.account);
  const c=i.cards?.length??0,a=i.api?.length??0,n=i.reported??'unknown';
  const dom=new Map((i.cards||[]).map(x=>[x.id,x])),native=new Map((i.api||[]).map(x=>[x.id,x]));
  const discrepancies=[...dom.values()].filter(x=>!native.has(x.id)||native.get(x.id).name!==x.name||native.get(x.id).count!==x.count).map(x=>x.name+' ('+(!native.has(x.id)?'missing native ID':'name/count mismatch')+')');
  for(const x of native.values())if(!dom.has(x.id))discrepancies.push(x.name+' (missing visible card)');
  return 'Visible cards '+c+' / '+n+' · Native list '+a+' / '+(i.apiTotal??'unknown')+'. '+g.reason+(i.error?' '+i.error:'')+(discrepancies.length?' Differences: '+discrepancies.slice(0,8).join('; ')+(discrepancies.length>8?' · '+(discrepancies.length-8)+' more':''):'');
}
function modelMessage(){
  const m=state.model;
  if(!m)return 'No validated personal model yet. Confirm authentic examples, then train & validate. Ranking scores are not probabilities; automatic eligibility remains off.';
  const {train,tune,calibration,test}=m.counts||{};
  const t=m.test||{},precision=t.total?(100*t.correct/t.total).toFixed(1)+'%':'not measurable';
  return (m.passed?'Independent validation passed for '+m.classes.length+' collection(s).':'Independent validation has not passed.')+' Train '+(train||0)+' · Tune '+(tune||0)+' · Calibrate '+(calibration||0)+' · Test '+(test||0)+'. Accepted held-out results '+(t.correct||0)+' / '+(t.total||0)+'; precision '+precision+'. Settings, evidence or collection changes invalidate the old model.';
}
function currentFull(v){return completeSourceAnalysis(v)&&v.analysisKey===state.analysisKey;}
function currentConfidence(v){
  const p=v.prediction,m=state.model;
  return currentFull(v)&&m?.passed===true&&p?.sourceHash===v.sourceHash&&p?.modelSignature===m.signature&&m.classes?.includes(p.collectionId)&&Number.isFinite(p.confidence)&&p.confidence>=0&&p.confidence<=1?p.confidence:null;
}
function render(){
  $('active-account').textContent=state.account?'@'+state.account:tr('No account selected');
  const importRun=state.favoritesImport,verifiedImport=importRun?.status==='completed'&&importRun.completionBasis==='stable-visible-end-and-matching-favorites-count'&&!importRun.historicalOnly;
  const usableImport=verifiedImport||usableFavoritesScan(importRun);
  const inventoryOk=inventoryStatus(state.inventory,state.account).ok;
  $('setup-state').textContent=tr(!state.account?'Connect account':!usableImport?'Verify Favorites':!inventoryOk?'Verify collections':!verifiedImport?'Ready to analyze observed Favorites':'Ready to analyze');
  $('inventory-status').textContent=tr(invMessage());$('collection-inventory').textContent=tr(invMessage());$('model-status').textContent=tr(modelMessage());
  const metrics=$('metrics');metrics.replaceChildren();
  const memberships=new Set(state.memberships.filter(m=>membershipSnapshotMatches(m.snapshot,state.account,state.collections.find(c=>c.id===m.id))).flatMap(m=>m.snapshot.ids||[]));
  const active=state.videos.filter(v=>v.favorite&&!v.excluded);
  const stats=[['Imported posts',state.videos.length,''],['Active favorites',active.length,'favorite'],['Observed in collections',active.filter(v=>memberships.has(v.id)).length,'assigned'],['Not observed in collections',active.filter(v=>!memberships.has(v.id)).length,'unassigned'],['Excluded',state.videos.filter(v=>v.excluded).length,'excluded'],['Analyzed',state.videos.filter(v=>v.authentic&&v.prediction).length,'analyzed'],['Needs review',state.videos.filter(v=>v.status==='review').length,'review'],['Queued',state.videos.filter(v=>['queued','analyzing'].includes(v.status)).length,'queued']];
  for(const [name,value,filter] of stats){const d=el('button','','metric');d.type='button';d.setAttribute('aria-label',tr(name)+': '+value);d.append(el('span',tr(name)),el('strong',value));d.onclick=()=>{$('library-filter').value=filter;state.libraryPage=0;goto('library');};metrics.append(d);}
  $('migration-status').textContent=state.videos.length+' imported posts · '+state.scopeExclusions.length+' scope exclusions · '+state.photoDecisions.length+' historical photo decisions · '+state.legacyJournal.length+' historical placement operations.';
  $('queue-status').textContent=(Object.entries(state.videos.reduce((a,v)=>(a[v.status||'unknown']=(a[v.status||'unknown']||0)+1,a),{})).map(([k,v])=>tr(labels[k]||k)+': '+v).join(' · ')||tr('No imported posts yet.'))+' · Compatible full-evidence: '+active.filter(currentFull).length+' / '+active.length+' active favorites · Structurally complete: '+active.filter(completeSourceAnalysis).length;
  const summary=state.membershipAudit?.summary;
  $('membership-audit-status').textContent=summary?summary.collectionsAudited+' / '+summary.collectionsExpected+' collections checked · '+summary.totalMemberships+' memberships · '+summary.uniqueVideoIds+' unique posts · '+summary.duplicateMemberships+' duplicate memberships · '+(summary.complete?'Complete at audit time':'Incomplete')+' · '+(summary.checkedAt||'')+(summary.retryOnly?' · '+summary.collectionsRetained+' earlier count matches retained, not fresh verification':''):'No full membership audit yet.';
  const canResume=!!importRun&&!importRun.historicalOnly&&['paused','interrupted','running'].includes(importRun.status);
  $('start-favorites-import').textContent=tr(canResume?'Resume Favorites scan':importRun?'Sync Favorites again':'Scan all Favorites');
  const pass=importRun?.passSummary||(usableImport?favoritesPassSummary(importRun,importRun.previousPass):null);
  const cumulative=cumulativeFavorites(state.videos,importRun);
  $('favorites-cumulative-status').textContent=cumulative.everObserved+' unique IDs ever directly observed in Favorites · '+cumulative.bestPass+' best completed pass · '+cumulative.latestObserved+' latest pass'+(cumulative.newAcrossAllPasses!==null?' · '+cumulative.newAcrossAllPasses+' new across all scans in latest pass':'')+(cumulative.arithmeticDifference!==null?' · reported count minus historical union: '+cumulative.arithmeticDifference:'')+'. The historical union does not verify current membership or completeness.';
  $('fresh-favorites-retry').disabled=state.busy||!state.account||!state.tabId||!usableImport;
  $('favorites-import-status').textContent=importRun?((importRun.count||0)+(Number.isSafeInteger(importRun.expectedCount)?' / '+importRun.expectedCount:' / unknown')+' unique Favorites · '+(verifiedImport?'Count matched':usableImport?'Visible list exhausted; total not verified':importRun.status==='completed'?'Legacy scan; completeness unverified':importRun.status||'unknown')+(pass?.notAccountedFor>0?' · '+pass.notAccountedFor+' not accounted for by this scan':'')+(pass?.previousObserved!=null?' · '+pass.newSincePrevious+' newly seen vs previous pass; '+pass.previousNotSeen+' previously seen but not seen this pass':'')+' · '+(importRun.lastStepAt||importRun.startedAt||'')+(importRun.error?' · '+importRun.error:'')):'No Favorites scan has been run yet.';
  $('connection-status').textContent=state.tabId?(state.account?tr('Selected TikTok tab')+' · @'+state.account+' ('+tr('verified on read')+')':tr('TikTok tab selected · confirm account')):tr('No TikTok tab selected');
  $('next-step').textContent=tr(!state.account?'Connect your TikTok account':!usableImport?'Scan and verify Favorites':!inventoryOk?'Sync and verify collections':state.videos.some(v=>!v.excluded&&['queued','analyzing'].includes(v.status))?'Analyze queued items':'Review suggestions');
  $('next-action').textContent=tr(!state.account?'Connect TikTok':!usableImport?(canResume?'Resume scan':'Scan Favorites'):!inventoryOk?'Sync collections':state.videos.some(v=>!v.excluded&&['queued','analyzing'].includes(v.status))?'Start analysis':'Open review');
  $('next-action').disabled=state.busy;
  for(const id of ['start-favorites-import','sync-collections','sync-collections-alt','probe-tiktok-page'])$(id).disabled=state.busy||!state.account||!state.tabId;
  for(const id of ['start','start-library'])$(id).disabled=state.busy||!state.account||!state.tabId||state.collections.length<2||!state.videos.some(v=>!v.excluded&&['queued','analyzing'].includes(v.status));
  $('validate-model').disabled=state.busy||!state.account||state.collections.length<2||!state.videos.some(reviewedTrainingExample);
  $('audit-all-collections').disabled=state.busy||!state.tabId||!(state.inventory?.cards?.length||state.inventory?.api?.length);
  $('audit-retry-collections').disabled=$('audit-all-collections').disabled;
  $('detect-account').disabled=state.busy||!state.tabId;
  $('open-favorites').disabled=state.busy||!state.tabId||!state.account;
  for(const id of ['quick-import','runner-import'])$(id).disabled=state.busy||!state.tabId||!state.account||!!runnerJob;
  $('runner-analysis').disabled=$('start').disabled||!!runnerJob;
  $('queue-active').disabled=state.busy||!state.videos.some(v=>!v.excluded&&!v.confirmed&&!v.authentic&&v.favoriteObservation!=='not-seen-in-count-matched-scan');
  $('recover-interrupted').disabled=state.busy||!state.videos.some(v=>v.status==='analyzing')&&!state.batchRuns.some(r=>r.status==='running');
  $('retry-errors').disabled=state.busy||!state.videos.some(v=>v.status==='error'&&!v.excluded);$('retry-missing').disabled=state.busy||!state.videos.some(v=>v.status==='needs_content'&&!v.excluded);
  $('retry-incomplete').disabled=state.busy||!state.videos.some(v=>incompleteAnalysis(v,state.analysisKey));
  const collectionSelect=$('library-collection'),selectedCollection=collectionSelect.value;collectionSelect.replaceChildren(el('option',tr('All collections')));collectionSelect.firstChild.value='';
  for(const c of state.collections){const option=el('option',c.name);option.value=c.id;collectionSelect.append(option);}collectionSelect.value=state.collections.some(c=>c.id===selectedCollection)?selectedCollection:'';
  $('selection-count').textContent=state.selectedIds.size+' selected';$('queue-selected').disabled=state.busy||!state.selectedIds.size;
  const recovery=recoverySummary(state.videos,state.favoritesImport,state.memberships);
  $('recovery-status').textContent=recovery.everObserved+' ever directly observed · '+recovery.latestObserved+' seen in latest scan · '+(recovery.unknownCount??'unknown')+' latest-pass count gap · '+recovery.nativeFavoriteOutsideDirect+' independently identified by exact post favorite flag outside direct scans · '+recovery.nativeNotFavorite+' exact post responses not favorited · '+recovery.collectionNeverSeen+' collection IDs never directly observed as favorites · '+recovery.knownPreviouslySeen+' previously observed known candidates absent this pass · '+recovery.available+' accessible · '+recovery.unavailable+' inaccessible at exact checked URL · '+recovery.unverified+' unverified. These groups may overlap; collection membership does not prove favorite status.';
  $('recover-all-sources').disabled=$('recover-collections').disabled=state.busy||!state.account||!state.tabId;
  $('runner-sync-all').disabled=state.busy||!state.account||!state.tabId||!!runnerJob;
  $('check-known-posts').disabled=state.busy||!state.account||!state.tabId||!usableFavoritesScan(state.favoritesImport)||!recoveryCandidates(state.videos,state.favoritesImport,state.memberships).length;
  $('export-recovery').disabled=state.busy||!state.account;
  const schedule=syncSchedule?.account===state.account?syncSchedule:null;
  $('sync-schedule').value=String(schedule?.hours||0);$('sync-schedule').disabled=$('save-sync-schedule').disabled=state.busy||!state.account||!!runnerJob;
  $('sync-schedule-status').textContent=schedule?.hours?'Scheduled every '+schedule.hours+' hours · '+(schedule.lastResult||'Not run yet')+' · next due '+new Date(schedule.nextDue||Date.now()).toLocaleString()+'. Requires Chrome open and the active own Favorites tab.':'Off. Scheduled full scans require Chrome open and the active own Favorites tab.';
  renderList(false);renderList(true);renderCollections();renderJournal();renderBenchmark();
}
function renderBenchmark(){
  const node=$('benchmark-item'),status=$('benchmark-status');node.replaceChildren();
  const run=state.account&&benchmark?.account===state.account?benchmark:null,s=run?summarizeBenchmark(run):null;
  $('standard-review-panel').hidden=!!(s&&!s.complete);
  $('start-benchmark').disabled=state.busy||!state.account||state.collections.length<2||!!(s&&!s.complete);
  $('export-benchmark').disabled=state.busy||!s?.complete;
  if(!s){status.textContent=tr('No benchmark has been created.');return;}
  const percent=v=>v===null?'n/a':(100*v).toFixed(1)+'%';
  status.textContent=tr('Reviewed')+' '+s.reviewed+' / '+s.sample+' · '+tr('Eligible analyzed candidates')+': '+run.eligibleCandidates+' / '+run.activeFavorites;
  if(s.complete){
    node.append(el('p',tr('Scored decisions')+': '+s.scored+' · '+tr('Ambiguous')+': '+s.ambiguous+' · '+tr('Unavailable')+': '+s.unavailable));
    node.append(el('p',tr('Top-1 accuracy on scored items')+': '+percent(s.top1Accuracy)+' · '+tr('Conservative accuracy on entire sample')+': '+percent(s.conservativeAccuracy)));
    node.append(el('p',tr('Accepted coverage')+': '+percent(s.acceptedCoverage)+' · '+tr('Conservative accepted precision')+': '+percent(s.acceptedPrecisionConservative)+' · '+tr('95% Wilson lower bound')+': '+percent(s.acceptedLower95)));
    node.append(el('p','This benchmark never authorizes placement or establishes accuracy on unprocessed favorites. Completed blind labels can contribute held-out evidence to a separate model validation; they are never training examples.'));return;
  }
  const item=run.items.find(i=>!i.decision),v=state.videos.find(v=>v.id===item.videoId),card=el('article','','record');
  card.append(el('h3',tr('Blind review')+' '+(s.reviewed+1)+' / '+s.sample));
  const current=currentFull(v)&&v.sourceHash===item.sourceHash&&v.analysisKey===item.analysisKey&&!v.excluded&&v.favorite;
  if(current){
    if(v.description)card.append(el('p',v.description,'excerpt'));
    if(v.transcript)card.append(el('p',v.transcript,'excerpt'));
    if(v.ocr)card.append(el('p',v.ocr,'excerpt'));
    card.append(link('Open exact TikTok post',item.url),button('Preview locally',()=>openPreview(v)));
  }else card.append(el('p',tr('Saved evidence is unavailable or changed. Record unavailable.'),'warning'));
  const choice=el('select');choice.setAttribute('aria-label',tr('Independent collection label'));choice.disabled=state.busy||!current;
  const placeholder=el('option',tr('Choose without seeing the prediction'));placeholder.value='';choice.append(placeholder);
  for(const c of run.categories){const o=el('option',c.name);o.value=c.id;choice.append(o);}
  const check=el('input');check.type='checkbox';check.disabled=state.busy||!current;const attestation=el('label','','inline');attestation.append(check,el('span',tr('I reviewed the entire original post, including every photo slide, without consulting the prediction.')));
  const save=(kind)=>withTask('Save blind review',async()=>{const latest=await get(state.account,'benchmark',run.id);const fresh=await get(state.account,'video',item.videoId);if(kind!=='unavailable'&&!currentFull(fresh))throw Error('Fresh compatible full evidence is required before blind review.');const next=recordBenchmarkDecision(latest,item.videoId,{kind,collectionId:choice.value,reviewedAllContent:check.checked,reviewedWithoutPrediction:check.checked},fresh);await put(state.account,'benchmark',run.id,next);if(summarizeBenchmark(next).complete)await invalidateModel('Independent held-out evidence changed');setNotice('Blind decision saved. No TikTok change was made.');});
  const labelButton=button('Record independent label',()=>save('label'),'primary'),ambiguousButton=button('Record ambiguous',()=>save('ambiguous')),missingButton=button('Record unavailable',()=>save('unavailable'));
  const update=()=>{labelButton.disabled=state.busy||!current||!check.checked||!choice.value;ambiguousButton.disabled=state.busy||!current||!check.checked;};check.addEventListener('change',update);choice.addEventListener('change',update);update();
  const actions=el('div','','actions');actions.append(labelButton,ambiguousButton,missingButton);card.append(choice,attestation,actions);node.append(card);
}
function filterVideos(review){
  const search=$(review?'review-search':'library-search').value.toLowerCase().trim(),filter=$(review?'review-filter':'library-filter').value;
  const memberMap=new Map();for(const m of state.memberships)if(membershipSnapshotMatches(m.snapshot,state.account,state.collections.find(c=>c.id===m.id)))for(const id of m.snapshot.ids||[]){const c=memberMap.get(id)||[];c.push(m.id);memberMap.set(id,c);}
  const media=review?'':$('library-media').value,collection=review?'':$('library-collection').value,confidence=review?'':$('library-confidence').value;
  const sort=review?$('review-sort').value:$('library-sort').value;
  return state.videos.filter(v=>{
    if(review){
      if(v.excluded)return false;
      if(filter==='confirmed'){if(!v.confirmed)return false;}
      else if(v.confirmed||v.status==='queued'||v.status==='analyzing')return false;
      if(filter==='authentic'&&!v.authentic)return false;
      if(filter==='needs_content'&&v.status!=='needs_content')return false;
    }else if(filter){
      if(filter==='favorite'){if(!v.favorite||v.excluded)return false;}
      else if(filter==='assigned'){if(!memberMap.has(v.id)||!v.favorite||v.excluded)return false;}
      else if(filter==='unassigned'){if(memberMap.has(v.id)||!v.favorite||v.excluded)return false;}
      else if(filter==='analyzed'){if(!v.authentic||!v.prediction)return false;}
      else if(filter==='not-seen'){if(v.favoriteObservation!=='not-seen-in-count-matched-scan')return false;}
      else if(v.status!==filter&&(filter!=='queued'||v.status!=='analyzing'))return false;
    }
    if(media&&v.mediaType!==media)return false;
    if(collection&&v.label!==collection&&v.prediction?.collectionId!==collection&&!memberMap.get(v.id)?.includes(collection))return false;
    const calibrated=currentConfidence(v);
    if(confidence==='high'&&!(calibrated!==null&&calibrated>=MIN_CONFIDENCE))return false;
    if(confidence==='low'&&!(calibrated!==null&&calibrated<MIN_CONFIDENCE))return false;
    if(confidence==='unknown'&&calibrated!==null)return false;
    const c=state.collections.find(x=>x.id===(v.label||v.prediction?.collectionId));
    return !search||[v.id,v.description,v.transcript,v.creator,c?.name,v.legacySuggestion].filter(Boolean).join(' ').toLowerCase().includes(search);
  }).sort((a,b)=>{if(review&&Boolean(a.reviewDeferredAt)!==Boolean(b.reviewDeferredAt))return Number(!!a.reviewDeferredAt)-Number(!!b.reviewDeferredAt);if(review&&a.reviewDeferredAt&&b.reviewDeferredAt)return a.reviewDeferredAt.localeCompare(b.reviewDeferredAt);if(sort==='confidence-low')return (currentConfidence(a)??-1)-(currentConfidence(b)??-1)||a.id.localeCompare(b.id);if(sort==='confidence-high')return (currentConfidence(b)??-1)-(currentConfidence(a)??-1)||a.id.localeCompare(b.id);if(sort==='status')return String(a.status).localeCompare(String(b.status))||a.id.localeCompare(b.id);return String(b.lastFavoriteSeenAt||b.sourceCheckedAt||b.savedAt||'').localeCompare(String(a.lastFavoriteSeenAt||a.sourceCheckedAt||a.savedAt||''))||a.id.localeCompare(b.id);});
}
function renderList(review){
  const name=review?'review':'library',node=$(name+'-rows'),items=filterVideos(review),key=review?'reviewPage':'libraryPage',pageSize=Number($(name+'-page-size').value)||30,max=Math.max(0,Math.ceil(items.length/pageSize)-1);
  state[key]=Math.max(0,Math.min(max,state[key]));
  const offset=state[key]*pageSize;
  node.replaceChildren();
  if(!review)node.classList.toggle('grid-view',$('library-view').value==='grid');
  if(!items.length)node.append(el('div',state.videos.length?'No matching items. Change or clear the filters.':review?'Analyze imported favorites to review suggestions.':'Import your favorites from Overview.','empty'));
  for(const v of items.slice(offset,offset+pageSize))node.append(videoRow(v,review));
  $(name+'-count').textContent=items.length?(offset+1)+'–'+Math.min(offset+pageSize,items.length)+' of '+items.length:'0 items';
  $(name+'-prev').disabled=state.busy||state[key]===0;$(name+'-next').disabled=state.busy||state[key]>=max;
}
function videoRow(v,review){
  const record=el('article','','record'),head=el('div','','record-head'),left=el('div'),c=state.collections.find(x=>x.id===(v.label||v.prediction?.collectionId));
  if(typeof v.thumbnail==='string'&&v.thumbnail.length<90000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v.thumbnail)){const image=el('img');image.className='video-thumb';image.alt='Local post preview';image.loading='lazy';image.src=v.thumbnail;head.append(image);}else{const ph=el('div',v.mediaType==='photo'?'PHOTO':'VIDEO','video-thumb placeholder');ph.setAttribute('aria-hidden','true');head.append(ph);}
  left.append(el('h3',clean(v.description,180)||'Untitled '+(v.mediaType||'post')),el('small',(v.creator?'@'+v.creator+' · ':'')+(v.mediaType||'video')+(v.favorite?' · favorite':' · not confirmed as favorite')));
  if(!review&&!v.excluded){const select=el('input');select.type='checkbox';select.checked=state.selectedIds.has(v.id);select.disabled=state.busy;select.setAttribute('aria-label','Select '+(clean(v.description,50)||v.id));select.addEventListener('change',()=>{select.checked?state.selectedIds.add(v.id):state.selectedIds.delete(v.id);$('selection-count').textContent=state.selectedIds.size+' selected';$('queue-selected').disabled=state.busy||!state.selectedIds.size;});head.append(select);}
  head.append(left,el('span',tr(labels[v.status]||v.status||'Queued'),'tag'));record.append(head);
  const p=el('p',c?'Collection: '+c.name+(v.confirmed?' (confirmed)':' (suggested)'):'No collection suggestion');
  record.append(p);
  const archived=archivedByVideo.get(v.id)||[];
  if(archived.length){
    const details=el('details');details.append(el('summary','Historical archive analysis ('+archived.length+') · review only'));
    for(const a of archived.slice().sort((x,y)=>y.checkedAt.localeCompare(x.checkedAt))){
      const top=a.ranking[0],target=a.ranking.find(r=>a.targetCollectionIds.includes(r.collectionId));
      const name=r=>r?state.collections.find(c=>c.id===r.collectionId)?.name||r.collectionId:'none';
      details.append(el('p',a.coverage+' · '+a.checkedAt+' · no current source verification, independent label or confidence'));
      details.append(el('small',a.model+' · '+(a.rankingScope==='historical-target-only'?'Exploratory target-only proposal: '+name(top):'Archived profile-set proposal: '+name(top)+' · Historical target-scope proposal: '+name(target))));
      details.append(el('small','Source row SHA-256: '+a.rowSha256+' · Result SHA-256: '+a.resultSha256));
    }
    record.append(details);
  }
  if(v.photoCoverage)record.append(el('small','Carousel evidence: '+v.photoCoverage.analyzed+' / '+v.photoCoverage.expected+' slides analyzed'+(completePhotoEvidence(v)?' · complete':' · review only')));
  if(v.analysisDepth==='text-triage')record.append(el('small','Text-first triage · full evidence required for automatic eligibility'));
  const memberNames=state.memberships.filter(m=>membershipSnapshotMatches(m.snapshot,state.account,state.collections.find(c=>c.id===m.id))&&m.snapshot.ids.includes(v.id)).map(m=>state.collections.find(c=>c.id===m.id)?.name).filter(Boolean);
  if(memberNames.length)record.append(el('small','Observed in: '+memberNames.join(', ')));
  if(v.favoriteObservation==='not-seen-in-count-matched-scan')record.append(el('p','Not seen in the last count-matched scan. Historical data is preserved.','warning'));
  if(v.collectionDiscoveryIds?.length&&!v.favorite)record.append(el('p','Collection-discovered candidate; favorite membership not verified.','warning'));
  if(v.availability)record.append(el('small','Exact post access: '+v.availability+' · '+(v.availabilityCheckedAt||'')+(v.availabilityError?' · '+v.availabilityError:'')));
  if(v.prediction){
    const calibrated=currentConfidence(v);
    const conf=calibrated!==null?'Calibration estimate '+Math.floor(100*calibrated)+'% (held-out lower bound)':'Uncalibrated or outdated ranking; current confidence unavailable';
    record.append(el('small',conf+' · '+(v.authentic?'exact native source':'source not verified')));
    if(v.prediction.ranking?.length){
      const ranks=el('div','','rank');for(const r of v.prediction.ranking.slice(0,3)){
        const line=el('div','','rank-row'),bar=el('span','','bar'),i=el('i');i.style.width=Math.max(0,Math.min(100,r.score*100))+'%';bar.append(i);line.append(el('span',r.name),bar,el('span',(r.score*100).toFixed(1)));ranks.append(line);
      }record.append(ranks,el('small','Ranking scores, not confidence percentages.'));
      const top=v.prediction.ranking[0];if(top.signals?.length)record.append(el('small','Why '+top.name+': '+top.signals.map(x=>x.name+' '+Math.round(x.score*100)+'/100').join(' · ')+' (individual ranking signals, not probabilities).'));
    }
  }
  if(v.legacySuggestion)record.append(el('small','Imported suggestion (unverified): '+v.legacySuggestion));
  if(v.legacyConfidence!=null)record.append(el('small','Historical confidence: '+Math.round(v.legacyConfidence*100)+'% · not a current calibrated score'));
  if(v.excluded)record.append(el('small','Excluded from active scope: '+(v.exclusionReason||'historical user-approved exclusion')));
  if(v.historicalPhotoDecision)record.append(el('small','Historical photo decision preserved · review required before any new action'));
  if(v.manualFrame)record.append(el('small','Manual visible frame captured: '+v.manualFrame.capturedAt+' · SHA-256 '+v.manualFrame.sha256));
  if(v.observedLabel)record.append(el('p','Existing membership observed: '+(state.collections.find(c=>c.id===v.observedLabel)?.name||v.observedLabel)));
  const d=el('details');d.append(el('summary',tr('Evidence & diagnostics')));
  d.append(el('small','TikTok ID: '+v.id));
  for(const [label,value] of [['Description',v.description],['Transcript ('+(v.transcriptSource||'unknown')+')',v.transcript],['OCR',v.ocr],['Evidence SHA-256',v.sourceHash],['Manual frame metadata',v.manualFrame?JSON.stringify({...v.manualFrame,blob:undefined},null,2):''],['Analysis warnings',(v.analysisIssues||[]).join('\n')],['Historical classification record',v.legacyRecord?JSON.stringify(v.legacyRecord,null,2):''],['Historical photo decision',v.historicalPhotoDecision?JSON.stringify(v.historicalPhotoDecision,null,2):''],['Error',v.error]]){
    if(value)d.append(el('h3',label),el('p',String(value),'excerpt'));
  }
  if(d.children.length===2)d.append(el('p','No evidence captured yet.'));
  record.append(d);
  const actions=el('div','','actions');
  if(videoLink(v.url)?.id===v.id)actions.append(link('Open TikTok post ↗',v.url));
  if(!v.excluded&&(v.favorite||v.availability==='available'))actions.append(button('Preview locally',()=>openPreview(v)));
  if(!review&&!v.excluded)actions.append(button('Queue for analysis',()=>withTask('Queue item',async()=>{const old=await get(state.account,'video',v.id);await put(state.account,'video',v.id,{...old,status:'queued',error:''});setNotice('Item queued. Confirmed labels are preserved.');})));
  if(review&&state.collections.length){
    const select=el('select');select.setAttribute('aria-label','Collection for '+v.id);
    const placeholder=el('option','Choose existing collection');placeholder.value='';select.append(placeholder);
    for(const c of state.collections){const o=el('option',c.name);o.value=c.id;select.append(o);}
    const observed=state.memberships.filter(m=>membershipSnapshotMatches(m.snapshot,state.account,state.collections.find(c=>c.id===m.id))&&m.snapshot.ids.includes(v.id));
    select.value=v.label||v.prediction?.collectionId||v.observedLabel||(observed.length===1?observed[0].id:'');
    const attestation=el('input');attestation.type='checkbox';attestation.setAttribute('aria-label','I reviewed the complete original TikTok post and chose this collection myself');attestation.disabled=!currentFull(v);
    const reviewLabel=el('label');reviewLabel.append(attestation,document.createTextNode(' I reviewed the complete original TikTok post and chose this collection myself.'));actions.append(reviewLabel);
    const confirm=button(v.confirmed?'Save correction':'Confirm collection',()=>withTask('Save review',async()=>{
      const id=select.value;
      if(!state.collections.some(x=>x.id===id))throw Error('Select an existing collection.');
      const current=await get(state.account,'video',v.id);
      if(!current)throw Error('Video no longer exists.');
      const sourceReview=attestation.checked&&current.authentic&&current.sourceHash===v.sourceHash&&currentFull(current)?{sourceHash:current.sourceHash,collectionId:id,fullOriginalReviewed:true,reviewedAt:new Date().toISOString()}:null;
      const next={...current,label:id,confirmed:true,sourceReview,confirmedAt:new Date().toISOString(),reviewDeferredAt:null,status:'confirmed',prediction:current.prediction?{...current.prediction,automaticEligible:false,confidence:null,modelSignature:null}:null};
      await put(state.account,'video',v.id,next);
      await invalidateModel('New user feedback');
      setNotice(reviewedTrainingExample(next)?'Complete source review saved. Eligible for fitting only; independent held-out reviews are required for calibration.':'Label saved locally for review. Incomplete source evidence or attestation prevents use for model fitting or validation.');
    }),'primary');
    confirm.classList.add('confirm-review');confirm.setAttribute('aria-keyshortcuts','Alt+Enter');
    actions.append(select,confirm);
    if(!v.confirmed){const skip=button('Skip for now',()=>withTask('Defer review',async()=>{const current=await get(state.account,'video',v.id);await put(state.account,'video',v.id,{...current,reviewDeferredAt:new Date().toISOString()});setNotice('Item moved to the end of the review queue.');}));skip.classList.add('skip-review');skip.setAttribute('aria-keyshortcuts','Alt+ArrowRight');actions.append(skip);}
    if(v.confirmed&&v.label){
      actions.append(button('Prepare manual placement',()=>withTask('Prepare placement',async()=>{
        const current=await get(state.account,'video',v.id),target=state.collections.find(x=>x.id===current.label);
        if(!currentFull(current))throw Error('Fresh compatible full evidence is required before placement preparation.');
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
  const search=$('collection-search').value.toLowerCase().trim(),sort=$('collection-sort').value;
  const filtered=state.collections.filter(c=>[c.name,c.description,c.id].filter(Boolean).join(' ').toLowerCase().includes(search)).sort((a,b)=>sort==='count'?(b.count??-1)-(a.count??-1):sort==='unverified'?Number(a.verified)-Number(b.verified)||a.name.localeCompare(b.name):a.name.localeCompare(b.name));
  if(!filtered.length){node.append(el('div','No matching collections. Clear or change your search.','empty'));return;}
  for(const c of filtered){
    const card=el('article','','record'),head=el('div','','record-head'),left=el('div');
    const membership=state.memberships.find(x=>x.id===c.id)?.snapshot;
    left.append(el('h3',c.name),el('small',Number.isSafeInteger(c.count)?c.count+' observed items':'count unknown'));
    head.append(left,el('span',c.verified?'Native identity matched':'Needs verification','tag'));card.append(head);
    if(membership)card.append(el('small','Last membership audit: '+membership.ids.length+' IDs / '+(c.count??'unknown')+' profile count · detail '+(membership.detailCount??'unknown')+' · '+(membershipSnapshotMatches(membership,state.account,c)?'count matched':'count mismatch or incomplete')+' · '+(membership.checkedAt||'time unknown')+(membership.error?' · '+membership.error:'')));
    const assigned=state.videos.filter(v=>membership?.ids?.includes(v.id));card.append(el('small',assigned.filter(v=>v.authentic&&v.prediction).length+' analyzed · '+assigned.filter(v=>v.status==='review').length+' needs review'));
    const thumb=assigned.find(v=>typeof v.thumbnail==='string'&&v.thumbnail.length<90000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v.thumbnail));if(thumb){const image=el('img');image.className='video-thumb';image.alt='Local collection preview';image.loading='lazy';image.src=thumb.thumbnail;head.prepend(image);}
    const desc=el('input');desc.placeholder='Describe the content that belongs here';desc.value=c.description||'';desc.maxLength=500;desc.setAttribute('aria-label','Description for '+c.name);desc.disabled=state.busy;
    const row=el('div','','inline');row.append(desc,button('Save description',()=>withTask('Save collection profile',async()=>{
      const current=await get(state.account,'collection',c.id);if(!current)throw Error('Collection no longer exists');
      await put(state.account,'collection',c.id,{...current,description:clean(desc.value,500),embedding:null,embeddingKey:''});await invalidateModel('Collection profile changed');setNotice('Collection description saved.');
    })));card.append(row);
    const similar=state.collections.filter(x=>x.id!==c.id&&x.embedding?.length&&c.embedding?.length===x.embedding.length).map(x=>({name:x.name,similarity:cosine(c.embedding,x.embedding)})).filter(x=>x.similarity>=.85).sort((a,b)=>b.similarity-a.similarity).slice(0,3);
    if(similar.length)card.append(el('small','Similar profile wording: '+similar.map(x=>x.name).join(', ')+' · inspect overlap before review'));
    const actions=el('div','','actions');
    if(c.url)actions.append(link('Open collection ↗',c.url));
    if(membership?.complete&&assigned.some(v=>v.authentic&&v.description))actions.append(button('Suggest description',()=>{const stop=new Set(['this','that','with','from','your','have','will','about','video','photo','created','original','sound','the','and','for','you','are','een','het','van','voor','met','dat','die','deze','zijn','wordt','niet','door','over']);const words=new Map();for(const v of assigned.filter(v=>v.authentic&&v.description).slice(0,100))for(const word of new Set(String(v.description).normalize('NFKC').toLowerCase().match(/[\p{L}]{4,}/gu)||[]))if(!stop.has(word))words.set(word,(words.get(word)||0)+1);const terms=[...words].filter(x=>x[1]>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,10).map(x=>x[0]);if(terms.length){desc.value=c.name+': '+terms.join(', ');setNotice('Draft based on authentic descriptions of observed members. Review it before saving.');}else setNotice('Not enough recurring terms in authentic member descriptions.',true);}));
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
      card.append(el('small',Number.isSafeInteger(run.complete)&&Number.isSafeInteger(run.partial)?run.complete+' full-evidence · '+run.partial+' partial/review-only':'Full-evidence breakdown not recorded for this older run'));
      if(run.stopReason||run.error)card.append(el('small','Stopped: '+(run.stopReason||run.error)));
      node.append(card);
    }
  }
}
async function invalidateModel(reason){
  await put(state.account,'model','latest',{value:null,invalidatedReason:reason});
  state.model=null;
  const changed=state.videos.filter(v=>v.prediction?.confidence!=null||v.prediction?.automaticEligible||v.status==='suggested');
  if(changed.length){
    const current=new Map((await list(state.account,'video')).map(v=>[v.id,v]));
    await putMany(state.account,'video',changed.filter(v=>current.has(v.id)).map(v=>invalidatePrediction(current.get(v.id))));
  }
}
async function syncCollections(signal){
  progress({message:'Verifying signed-in TikTok account',progress:5});
  const info=await call('account');if(info.owner!==state.account)throw Error('Select the TikTok tab signed into @'+state.account+'.');
  if(signal.aborted)throw signal.reason;
  if(info.profile!==state.account)await navigateTabAndWait(state.tabId,'https://www.tiktok.com/@'+state.account,signal);
  progress({message:'Opening Favorites > Collections in TikTok',progress:15});
  await chrome.tabs.update(state.tabId,{active:true});
  let loaded=await call('openCollections'),idle=0;
  for(let i=0;i<12&&loaded.cards!==loaded.reported&&idle<3;i++){
    if(signal.aborted)throw signal.reason;
    progress({message:'Loading collection cards '+loaded.cards+' / '+(loaded.reported??'unknown'),progress:loaded.reported>0?20+45*Math.min(1,loaded.cards/loaded.reported):20});
    loaded=await call('collectionStep');if(loaded.done)break;idle=loaded.advanced?0:idle+1;
  }
  if(signal.aborted)throw signal.reason;
  progress({message:'Comparing '+loaded.cards+' visible cards with the native collection inventory',progress:70});
  const snap=await call('inventory');
  if(signal.aborted)throw signal.reason;
  if(/CAPTCHA|HTTP (?:401|403|429)|Unexpected HTML response|own TikTok profile/i.test(snap.error||''))throw Error(snap.error);
  if(snap.account!==state.account)throw Error('Collection inventory account mismatch.');
  progress({message:'Saving '+snap.cards.length+' visible cards and '+snap.api.length+' native collection identities',progress:90});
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
  const profileKey=rs=>JSON.stringify(rs.filter(c=>c.active!==false).map(c=>[c.id,c.name,c.description||'']).sort((a,b)=>a[0].localeCompare(b[0])));
  await putMany(state.account,'collection',rows);if(profileKey(all)!==profileKey(rows))await invalidateModel('Collection profiles changed');
  setNotice('Collection sync complete: '+snap.cards.length+' visible cards, '+snap.api.length+' native identities. '+(snap.complete?'Inventory consistent.':'Placement blocked: '+(snap.error||'Incomplete inventory.')),!snap.complete);
}
async function collectFavorites(signal,{scheduled=false}={}){
  if(!state.tabId)throw Error('Select your existing logged-in TikTok tab first.');
  if(scheduled){const tab=await chrome.tabs.get(state.tabId);if(!tab.active||new URL(tab.url).pathname.replace(/\/$/,'')!=='/@'+state.account)throw Error('Scheduled scan deferred: own profile is not active.');const visible=await call('favorites');if(!visible||!Array.isArray(visible.videos)||visible.visibility!=='visible')throw Error('Scheduled scan deferred: open visible Favorites first.');}else await ensureOwnFavorites(signal);
  // Keep the actual TikTok page visible for viewport-triggered lazy loading.
  if(!scheduled)await chrome.tabs.update(state.tabId,{active:true});
  const tab=await chrome.tabs.get(state.tabId);
  if(!tab.url?.startsWith('https://www.tiktok.com/'))throw Error('The selected tab is no longer on TikTok.');
  const parsed=new URL(tab.url),pageKey=parsed.pathname+parsed.search;
  const previous=await get(state.account,'favoritesImport','current');
  const resumable=previous&&!previous.historicalOnly&&['paused','interrupted','running','partial','unverified'].includes(previous.status)&&previous.pageKey===pageKey;
  const started=await call('favoritesStart',{resume:resumable?previous:null});
  if(started.account!==state.account)throw Error('Favorites session account does not match the selected Organizer account.');
  // A fresh document is independently recounted. A live paused pass retains its exact IDs.
  const previousPass=usableFavoritesScan(previous)?{observedIds:previous.observedIds,expectedCount:previous.expectedCount,completedAt:previous.completedAt}:!previous?.historicalOnly?previous?.previousPass??null:null;
  const priorRows=await list(state.account,'video'),priorStats=cumulativeFavorites(priorRows,previous),ever=directlyObservedIds(priorRows,previous);
  let checkpoint=started.resumed&&resumable?{...previous,...started,status:'running',idleRounds:0,resumedAt:new Date().toISOString(),cumulativeAtStart:previous.cumulativeAtStart??null,bestPass:priorStats.bestPass}:{id:'current',account:state.account,status:'running',startedAt:new Date().toISOString(),observedIds:[],count:0,steps:0,idleRounds:0,...started,initialExpectedCount:started.expectedCount??null,countChanged:false,previousCount:previous?.count??null,previousPass,cumulativeAtStart:ever.size,bestPass:priorStats.bestPass};
  await put(state.account,'favoritesImport','current',checkpoint);
  try{
    for(let i=0;i<10000;i++){
      if(signal.aborted)throw signal.reason||Error('Paused by user.');
      if(scheduled){const current=(await chrome.storage.local.get('favoritesSyncSchedule')).favoritesSyncSchedule;if(current?.account!==state.account||!current.hours)throw Error('Scheduled scan paused: periodic sync disabled.');if(!(await chrome.tabs.get(state.tabId)).active)throw Error('Scheduled scan interrupted: TikTok tab no longer active.');}
      const step=await call('favoritesStep',{checkpoint:{...checkpoint,scheduled}});
      if(step.account!==state.account||step.pageKey!==checkpoint.pageKey||step.documentId!==checkpoint.documentId)throw Error('Favorites page, document or account changed during collection.');
      const observedIds=[...checkpoint.observedIds],known=new Set(observedIds);
      for(const video of step.videos||[])if(validId(video.id)&&videoLink(video.url)?.id===video.id&&!known.has(video.id)){known.add(video.id);observedIds.push(video.id);}
      const expected=Number.isSafeInteger(step.expectedCount)?step.expectedCount:null;
      const countChanged=checkpoint.countChanged||expected!==checkpoint.initialExpectedCount;
      const nextCheckpoint={...checkpoint,status:'running',observedIds,count:observedIds.length,steps:checkpoint.steps+1,scrollTop:step.scrollTop,scrollHeight:step.scrollHeight,clientHeight:step.clientHeight,idleRounds:step.idleRounds,recoveryRounds:step.recoveryRounds,conservative:step.conservative===true,fastSteps:(checkpoint.fastSteps||0)+Number(step.fast===true),rewinds:(checkpoint.rewinds||0)+Number(step.rewound===true),visibility:step.visibility,visibleCount:step.visibleCount,lastStepAt:step.checkedAt,error:'',expectedCount:expected,countChanged};
      await mergeVideos(state.account,step.videos||[],{checkpoint:nextCheckpoint});checkpoint=nextCheckpoint;for(const id of observedIds)ever.add(id);
      progress({message:'Collected '+checkpoint.count+(expected!==null?' / '+expected:'')+' unique Favorites this pass · '+ever.size+' ever observed · '+checkpoint.steps+' scroll steps'+(step.rearmed?' · retriggering TikTok lazy loading':step.atBottom?' · checking end of list':''),progress:expected>0&&!countChanged?Math.min(99,100*checkpoint.count/expected):undefined});
      if(step.done){
        const status=favoritesCompletion(checkpoint);
        // A hidden/inactive source may have throttled lazy loading. Never report
        // an exhausted list on that basis; leave the saved checkpoint resumable.
        if(status!=='completed'&&(step.visibility!=='visible'||!(await chrome.tabs.get(state.tabId)).active))throw Error('Favorites scan interrupted: the TikTok tab was not active and visible at the apparent end. Resume with that tab visible; all previously observed IDs are retained.');
        const passSummary=favoritesPassSummary(checkpoint,checkpoint.previousPass);
        const terminal={...checkpoint,status,passSummary,bestPass:Math.max(checkpoint.bestPass||0,checkpoint.count),cumulativeAtEnd:ever.size,completedAt:new Date().toISOString(),completionBasis:status==='completed'?'stable-visible-end-and-matching-favorites-count':'stable-visible-end-without-matching-count'};
        const notObserved=status==='completed'?await reconcileFavorites(state.account,checkpoint.observedIds,terminal):null;
        if(status!=='completed')await put(state.account,'favoritesImport','current',terminal);
        checkpoint={...terminal,notObserved};
        const totals=cumulativeFavorites(await list(state.account,'video'),checkpoint);
        setNotice('Collected '+checkpoint.count+' unique Favorites this pass. '+totals.everObserved+' ever directly observed; best completed pass '+totals.bestPass+(totals.newAcrossAllPasses!==null?'; '+totals.newAcrossAllPasses+' new across all scans':'')+'. '+(status==='completed'?'Matches TikTok\'s visible Favorites count ('+expected+'). '+notObserved+' previously observed posts were not seen; their history is retained.':status==='partial'?'Visible list exhausted after '+(checkpoint.recoveryRounds||0)+' loading recovery attempts. TikTok reports '+expected+' items'+(countChanged?' and the count changed during the scan':'')+'. '+passSummary.notAccountedFor+' not seen in this pass; this is not the cumulative gap. Historical union is not a verified current inventory. Previous data retained.':'Completeness unverified: the Favorites count is unavailable. You can analyze observed items or retry later.'),status!=='completed');
        return;
      }
    }
    throw Error('Favorites scan reached the 10,000-step safety limit. Its checkpoint was saved and can be resumed.');
  }catch(error){
    const paused=signal.aborted;
    checkpoint={...checkpoint,status:paused?'paused':'interrupted',updatedAt:new Date().toISOString(),error:paused?'':errorText(error)};
    await put(state.account,'favoritesImport','current',checkpoint);
    if(paused){setNotice('Favorites scan paused safely after '+checkpoint.count+' unique videos. Resume the current tab, or recount after a page reload without duplicating saved items.');return;}
    throw error;
  }
}
async function ensureOwnFavorites(signal){
  const info=await call('account');if(info.owner!==state.account)throw Error('Selected TikTok tab is signed in to a different account. Select the matching account.');
  if(info.profile!==state.account)await navigateTabAndWait(state.tabId,'https://www.tiktok.com/@'+state.account,signal);
  if(signal?.aborted)throw signal.reason;
  return call('openFavorites');
}
function closePreview(){if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;previewState=null;$('media-preview-content').replaceChildren();}
async function showPreview(index,signal){
  const source=previewState?.source;if(!source)throw Error('Open a preview first.');
  const blob=await previewMedia(source,index,signal);if(signal?.aborted)throw signal.reason;
  if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=URL.createObjectURL(blob);
  const media=el(source.mediaType==='photo'?'img':'video');media.src=previewUrl;if(source.mediaType==='photo')media.alt='Carousel slide '+(index+1);else{media.controls=true;media.preload='metadata';media.playsInline=true;}
  media.addEventListener('error',()=>{$('media-preview-status').textContent='Media could not be decoded. Open the exact post on TikTok instead.';});
  $('media-preview-content').replaceChildren(media);previewState.index=index;
  $('media-preview-status').textContent=source.mediaType==='photo'?'Photo '+(index+1)+' / '+source.photoCount:'Video loaded locally; no upload';
  $('preview-prev').hidden=source.mediaType!=='photo'||index<=0;$('preview-next').hidden=source.mediaType!=='photo'||index>=source.photoCount-1;
}
async function openPreview(v){
  if(state.busy||!state.tabId)return setNotice('Select your authenticated TikTok tab first.',true);
  if(!await permissions({models:false,media:true}))return setNotice('Media access was not granted.',true);
  await withTask('Load local preview',async signal=>{const source=await call('evidence',{id:v.id,url:v.url});if(source?.id!==v.id||!source.authentic)throw Error('Post identity was not verified.');closePreview();previewState={source,index:0};$('media-preview-title').textContent=clean(v.description,80)||'Local preview';$('preview-native-link').href=v.url;await showPreview(0,signal);$('media-preview').showModal();});
}
async function auditAllCollections(signal,{retryOnly=false}={}){
  const inv=inventoryStatus(state.inventory,state.account);
  if(state.inventory?.account!==state.account||state.inventory?.ownProfile!==true)throw Error('Sync your own collection inventory first.');
  const current=new Set([...(state.inventory.cards||[]),...(state.inventory.api||[])].map(c=>c.id)),allTargets=state.collections.filter(c=>current.has(c.id)&&validId(c.id)&&Number.isSafeInteger(c.count)&&c.count>=0);
  if(!allTargets.length||allTargets.length>100)throw Error('No supported collection inventory or more than 100 collections.');
  const targets=retryOnly?membershipRetryTargets(allTargets,state.memberships,state.account):allTargets;
  if(!targets.length){setNotice('No identified collections require a retry. The previous observations are retained, not a new verification of current membership.');return;}
  const first=targets.find(c=>collectionLink(c.url)?.owner===state.account&&collectionLink(c.url)?.id===c.id);
  if(!first)throw Error('No exact collection page URL available. Sync collections again.');
  if(!state.tabId)throw Error('Select your authenticated TikTok tab first.');
  const tabId=state.tabId,original=await chrome.tabs.get(tabId);
  if(!original.url?.startsWith('https://www.tiktok.com/'))throw Error('Selected tab is no longer on TikTok.');
  const runStartedAt=new Date().toISOString(),attempted=new Set(),fresh=new Set(),failures=[];let navigated=false,blocked=false;
  const systemic=e=>/CAPTCHA|own TikTok profile|account|HTTP (?:401|403|429)|Unexpected HTML response/i.test(errorText(e));
  const archivePrevious=async(c,previous)=>{if(previous?.snapshot)await put(state.account,'membershipHistory',crypto.randomUUID(),{collectionId:c.id,snapshot:previous.snapshot,archivedAt:new Date().toISOString(),historicalOnly:true});};
  const persistSummary=async()=>{
    const memberships=await list(state.account,'membership'),byId=new Map(memberships.map(m=>[m.id,m.snapshot])),observedIds=new Set(),verifiedIds=new Set();let total=0,complete=0;
    for(const c of allTargets){const s=byId.get(c.id);if(s?.account!==state.account||s.collectionId!==c.id||s.historicalOnly||!Array.isArray(s.ids)||!s.ids.every(validId)||new Set(s.ids).size!==s.ids.length)continue;if(s.complete===true||s.identityVerified===true){total+=s.ids.length;s.ids.forEach(id=>observedIds.add(id));}if(membershipSnapshotMatches(s,state.account,c)){complete++;s.ids.forEach(id=>verifiedIds.add(id));}}
    const favoriteIds=new Set((await list(state.account,'video')).filter(v=>v.favorite&&!v.excluded).map(v=>v.id)),expected=state.inventory.reported??state.inventory.apiTotal??allTargets.length,full=!retryOnly&&inv.ok&&complete===allTargets.length&&fresh.size===allTargets.length&&!failures.length&&allTargets.length===expected&&!signal.aborted&&!blocked;
    const summary={collectionsAudited:complete,collectionsExpected:expected,collectionsIdentified:allTargets.length,collectionsAttempted:attempted.size,collectionsFresh:fresh.size,collectionsRetained:complete-fresh.size,totalMemberships:total,uniqueVideoIds:observedIds.size,duplicateMemberships:total-observedIds.size,importedFavorites:favoriteIds.size,unassignedImportedFavorites:full?[...favoriteIds].filter(id=>!verifiedIds.has(id)).length:null,membershipsNotInFavoriteExport:[...observedIds].filter(id=>!favoriteIds.has(id)).length,startedAt:runStartedAt,checkedAt:new Date().toISOString(),complete:full,retryOnly,failures:[...failures],authorizesWrites:false};
    await put(state.account,'membershipAudit','latest',{summary});return summary;
  };
  try{
    const initial=await call('account',{},tabId);if(initial.owner!==state.account)throw Error('Selected TikTok tab did not authenticate as the chosen own account.');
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
    for(let i=0;i<targets.length;i++){
      if(signal.aborted)throw signal.reason;
      const c=targets[i];
      attempted.add(c.id);
      progress({message:'Auditing '+(i+1)+' / '+targets.length+' · '+c.name,progress:100*i/targets.length});
      try{if(retryOnly){if(collectionLink(c.url)?.id!==c.id||collectionLink(c.url)?.owner!==state.account)throw Error('Exact collection URL missing');await navigateTabAndWait(tabId,c.url,signal);navigated=true;}
        const snapshot=await call('auditMembers',{collectionId:c.id,name:c.name,count:c.count,exactRoute:retryOnly},tabId);
        if(snapshot.account!==state.account||snapshot.collectionId!==c.id||snapshot.identityVerified!==true||!Array.isArray(snapshot.ids))throw Error('Independent membership identity verification failed for '+c.name);
        const previous=await get(state.account,'membership',c.id);await mergeVideos(state.account,discoveryRows(snapshot));await archivePrevious(c,previous);await put(state.account,'membership',c.id,{snapshot,historicalSnapshot:previous?.snapshot?.identityVerified||previous?.snapshot?.complete?previous.snapshot:previous?.historicalSnapshot});if(membershipSnapshotMatches(snapshot,state.account,c))fresh.add(c.id);else failures.push({id:c.id,name:c.name,error:snapshot.error||'Incomplete member count'});
      }catch(e){if(signal.aborted)throw signal.reason;const error=errorText(e);failures.push({id:c.id,name:c.name,error});const previous=await get(state.account,'membership',c.id);await archivePrevious(c,previous);await put(state.account,'membership',c.id,{snapshot:{account:state.account,collectionId:c.id,ids:[],complete:false,checkedAt:new Date().toISOString(),error},historicalSnapshot:previous?.snapshot?.identityVerified||previous?.snapshot?.complete?previous.snapshot:previous?.historicalSnapshot});if(systemic(e)){blocked=true;break;}}
      await persistSummary();
    }
    const summary=await persistSummary();
    await reload();
    setNotice('Read-only audit '+(summary.complete?'complete':'incomplete')+': '+summary.collectionsAudited+' / '+summary.collectionsExpected+' collections, '+summary.totalMemberships+' memberships, '+summary.membershipsNotInFavoriteExport+' IDs outside known favorites. '+(retryOnly?summary.collectionsRetained+' earlier count-matched audits retained; not fresh readbacks. ':'')+(failures.length?failures.map(x=>x.name+': '+x.error).slice(0,5).join('; ')+'. ':'')+'No TikTok changes were made.',!summary.complete);
  }catch(e){if(systemic(e))blocked=true;await persistSummary();throw e;}finally{if(navigated&&original.url&&!blocked)await navigateTabAndWait(tabId,original.url,null).catch(()=>{});}
}
async function checkMissingKnownPosts(signal,{newOnly=false}={}){
  if(!usableFavoritesScan(state.favoritesImport))throw Error('Finish a Favorites scan first.');
  const info=await call('account');if(info.owner!==state.account)throw Error('Select your authenticated own-account TikTok tab.');
  const allCandidates=recoveryCandidates(state.videos,state.favoritesImport,state.memberships),direct=directlyObservedIds(state.videos,state.favoritesImport),candidates=newOnly?allCandidates.filter(v=>!direct.has(v.id)):allCandidates,queue=candidates.slice(0,100);let checked=0,available=0,unavailable=0,unverified=0;
  for(const v of queue){if(signal.aborted)throw signal.reason;progress({message:'Checking known post '+(checked+1)+' / '+queue.length,progress:100*checked/queue.length});
    const result=await call('checkKnownPost',{id:v.id,url:v.url});if(result.id!==v.id||!['available','unavailable','unverified'].includes(result.availability))throw Error('Invalid exact post access result.');
    const current=await get(state.account,'video',v.id),next=applyNativeFavoriteCheck({...current,availability:result.availability,availabilityCheckedAt:result.checkedAt,availabilityError:result.error||''},result);
    if(result.availability==='available'){available++;next.url=videoLink(result.resolvedUrl)?.id===v.id?videoLink(result.resolvedUrl).url:current.url;next.creator=result.creator||current.creator;next.mediaType=result.mediaType||current.mediaType;if(!current.authentic&&!current.confirmed&&current.favorite===true)next.status='queued';}else if(result.availability==='unavailable')unavailable++;else unverified++;
    await put(state.account,'video',v.id,next);checked++;if(checked<queue.length)await new Promise(r=>setTimeout(r,1000));
  }
  setNotice('Checked '+checked+' known posts: '+available+' accessible, '+unavailable+' inaccessible at checked URL, '+unverified+' unverified. '+Math.max(0,candidates.length-checked)+' remain due'+(newOnly?'; '+(allCandidates.length-candidates.length)+' previously observed posts deferred to manual missing-post checks':'')+'. Exact native favorite flags are recorded separately. No TikTok favorite status was changed.');
}
async function discoverCollections(signal){await syncCollections(signal);if(signal.aborted)throw signal.reason;await reload(false);await auditAllCollections(signal,{retryOnly:state.memberships.length>0});}
async function syncAllSources(signal){await collectFavorites(signal);if(signal.aborted)throw signal.reason;await reload(false);await discoverCollections(signal);if(signal.aborted)throw signal.reason;await reload(false);if(usableFavoritesScan(state.favoritesImport))await checkMissingKnownPosts(signal,{newOnly:true});}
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
  const info=await call('account');if(info.owner!==state.account)throw Error('Select the TikTok tab signed into @'+state.account+'.');if(signal.aborted)throw signal.reason;
  const runId=crypto.randomUUID(),startedAt=new Date().toISOString();
  const run={id:runId,status:'running',startedAt,limit:state.settings.batchLimit,queued:queue.length,processed:0,analyzed:0,complete:0,partial:0,unavailable:0,failed:0};
  await put(state.account,'batchRun',runId,run);
  const models=localModels();let profiles;
  try{profiles=await prepareProfiles(models,signal);}catch(e){
    await put(state.account,'batchRun',runId,{...run,status:signal.aborted?'paused':'stopped',processed:0,analyzed:0,unavailable:0,failed:0,finishedAt:new Date().toISOString(),error:errorText(e)});
    throw e;
  }
  const blindLabels=collectBlindLabels(benchmarkRuns,state.videos,state.account),signature=await modelSignature(profiles,state.videos,blindLabels),analysisKey=await analysisKeyFor(profiles,state.settings);
  let analyzed=0,complete=0,partial=0,unavailable=0,failed=0,processed=0,consecutiveErrors=0,stopReason='';
  for(const v of queue){
    if(signal.aborted||state.stop)break;
    const original=await get(state.account,'video',v.id);
    await put(state.account,'video',v.id,{...original,status:'analyzing',error:''});
    progress({message:'Capturing exact source '+(processed+1)+' / '+queue.length+' · '+v.id,progress:100*processed/queue.length});
    let source;
    try{source=await call('evidence',{id:v.id,url:original.url});if(source?.id!==v.id||!source.authentic)throw Error('Exact source identity did not match.');}
    catch(e){
      if(signal.aborted){await put(state.account,'video',v.id,{...original,status:'queued'});break;}
      const message=errorText(e),temporary=/timeout|network|failed to fetch|HTTP (?:5\d\d|429)/i.test(message);
      if(isSourceAccessBlock(e)||/account/i.test(message)){stopReason=message;await put(state.account,'video',v.id,{...original,status:'queued',error:message});setNotice('Analysis stopped: '+message,true);break;}
      await put(state.account,'video',v.id,{...original,status:temporary?'error':'needs_content',error:message,errorKind:temporary?'temporary-source-error':'source-unavailable-or-unverified'});
      unavailable++;processed++;
      await put(state.account,'batchRun',runId,{...run,status:'running',processed,analyzed,complete,partial,unavailable,failed,updatedAt:new Date().toISOString()});
      await new Promise(r=>setTimeout(r,Number(state.settings.intervalSeconds||1)*1000));continue;
    }
    let committed=false;
    try{
      const forceFull=original.forceFullAnalysis===true||incompleteAnalysis({...original,status:'review'},analysisKey);
      const data=await analyzeEvidence({...source,manualFrame:original.manualFrame},profiles,state.settings,models,signal,progress,{forceFull});
      if(signal.aborted)throw signal.reason;
      const next=applyNativeFavoriteCheck({...mergeAnalyzedSource(original,data),forceFullAnalysis:forceFull&&!completeSourceAnalysis(data),url:videoLink(source.resolvedUrl)?.url||original.url,processedAt:new Date().toISOString(),error:''},{...source,availability:'available'});
      const prediction=predict(next,profiles,state.videos,state.model,signature);
      const status=next.confirmed?'confirmed':!evidenceText(next)&&!Object.keys(next.visual||{}).length?'needs_content':prediction.automaticEligible?'suggested':'review';
      await commitAnalyzedVideo(state.account,original,{...next,prediction,status});
      committed=true;
      analyzed++;if(completeSourceAnalysis(next))complete++;else partial++;processed++;consecutiveErrors=0;
      // A changed confirmed example invalidates the previously validated model.
      if((original.confirmed||blindLabels.some(r=>r.videoId===original.id))&&(original.sourceHash!==next.sourceHash||original.analysisKey!==next.analysisKey)){await reload(false);await invalidateModel('Reviewed source or analysis changed');}
    }catch(e){
      if(committed){state.model=null;stopReason=errorText(e);setNotice('Analysis saved, but follow-up validation stopped: '+stopReason,true);break;}
      if(signal.aborted||state.stop){await put(state.account,'video',v.id,{...original,status:'queued'});break;}
      if(isSourceAccessBlock(e)){stopReason=errorText(e);await put(state.account,'video',v.id,{...original,status:'queued',error:stopReason});setNotice('Analysis stopped: '+stopReason,true);break;}
      await put(state.account,'video',v.id,{...original,status:'error',error:errorText(e),errorKind:'local-analysis-error'});failed++;consecutiveErrors++;
      processed++;await put(state.account,'batchRun',runId,{...run,status:'running',processed,analyzed,complete,partial,unavailable,failed,updatedAt:new Date().toISOString()});
      if(consecutiveErrors>=3||isSystemicModelError(e)){stopReason=errorText(e);setNotice('Analysis paused after repeated or systemic model errors: '+stopReason+'. Check Settings and retry failed items.',true);break;}
    }
    await put(state.account,'batchRun',runId,{...run,status:'running',processed,analyzed,complete,partial,unavailable,failed,updatedAt:new Date().toISOString()});
    if(analyzed%5===0)await reload();
    if(processed<queue.length)await new Promise(r=>setTimeout(r,Number(state.settings.intervalSeconds||1)*1000));
  }
  await reload();
  const status=signal.aborted||state.stop?'paused':processed>=queue.length?(failed?'completed-with-errors':'completed'):'interrupted';
  await put(state.account,'batchRun',runId,{...run,status,processed,analyzed,complete,partial,unavailable,failed,stopReason,finishedAt:new Date().toISOString()});
  await reload();
  if(!$('notice').classList.contains('error'))setNotice((status==='paused'?'Paused. ':status==='completed'?'Batch finished. ':'Batch stopped. ')+complete+' full-evidence, '+partial+' partial/review-only, '+unavailable+' unavailable, '+failed+' failed. '+(allQueued.length-processed)+' active items remain queued. Progress is saved after every item.');
}
async function train(signal){
  const models=localModels(),profiles=await prepareProfiles(models,signal),blindLabels=collectBlindLabels(benchmarkRuns,state.videos,state.account),signature=await modelSignature(profiles,state.videos,blindLabels),analysisKey=await analysisKeyFor(profiles,state.settings);
  progress({message:'Evaluating grouped training, tuning, calibration and independent test sets'});
  const model=validateModel(state.videos,profiles,signature,analysisKey,blindLabels);
  await put(state.account,'model','latest',{value:model});
  const updated=state.videos.filter(v=>!v.excluded&&v.authentic&&!v.confirmed&&v.prediction&&!pendingAnalysis(v)).map(v=>{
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
for(const b of document.querySelectorAll('[data-page],[data-goto]'))b.addEventListener('click',()=>{setNotice('');goto(b.dataset.page||b.dataset.goto);});
bind('start',analysisClick);bind('start-library',analysisClick);bind('validate-model',trainClick);
bind('next-action',()=>{const r=state.favoritesImport;if(!state.account||!state.tabId){$('connect-panel').scrollIntoView({block:'start'});$('account-input').focus();return;}if(!usableFavoritesScan(r)&&!(r?.status==='completed'&&r.completionBasis==='stable-visible-end-and-matching-favorites-count'&&!r.historicalOnly)){$('start-favorites-import').click();return;}if(!inventoryStatus(state.inventory,state.account).ok){$('sync-collections').click();return;}if(!$('start').disabled){$('start').click();return;}goto('review');});
  bind('pause',()=>{state.stop=true;state.controller?.abort(Error('Paused by user'));state.models?.stop(Error('Paused by user'));progress({message:'Pausing safely. The current operation will save its checkpoint.'});$('pause').disabled=true;});
bind('open-tiktok',()=>chrome.tabs.create({url:'https://www.tiktok.com/'}).then(t=>{state.tabId=t.id;return tabs();}).catch(e=>setNotice(errorText(e),true)));
bind('refresh-tabs',()=>tabs().catch(e=>setNotice(errorText(e),true)));
$('tab-select').addEventListener('change',async()=>{state.tabId=Number($('tab-select').value)||null;render();if(state.tabId&&!state.account){try{const info=await call('account');if(validOwner(info.owner))$('account-input').value=info.owner;}catch{}}});
bind('open-favorites',()=>withTask('Open Favorites',async signal=>{
  const result=await ensureOwnFavorites(signal);setNotice('Favorites opened'+(Number.isSafeInteger(result.expectedCount)?' · '+result.expectedCount+' posts shown':'')+'. Start Scan all Favorites.');
}));
bind('close-preview',()=>$('media-preview').close());$('media-preview').addEventListener('close',closePreview);
for(const [id,delta] of [['preview-prev',-1],['preview-next',1]])bind(id,()=>withTask('Load carousel slide',async signal=>{if(previewState)await showPreview(previewState.index+delta,signal);}));
bind('detect-account',()=>withTask('Detect TikTok account',async()=>{const r=await call('account');if(!r.owner)throw Error('Own profile navigation control not recognized. Enter your username and open your own TikTok profile.');$('account-input').value=r.owner;setNotice('Detected @'+r.owner+'. Click Use account to confirm.');},{account:false}));
bind('save-account',()=>{if(!state.busy)setAccount($('account-input').value).then(()=>setNotice('Account selected.')).catch(e=>setNotice(errorText(e),true));});
for(const id of ['sync-collections','sync-collections-alt'])bind(id,()=>withTask('Sync existing collections',syncCollections));
bind('audit-all-collections',()=>withTask('Audit all collection memberships',auditAllCollections));
bind('audit-retry-collections',()=>withTask('Recheck unresolved collection memberships',signal=>auditAllCollections(signal,{retryOnly:true})));
bind('recover-collections',()=>withTask('Discover from existing collections',discoverCollections));
bind('check-known-posts',()=>withTask('Check known missing posts',checkMissingKnownPosts));
bind('recover-all-sources',()=>withTask('Recover from all sources',syncAllSources));
bind('export-recovery',()=>withTask('Export recovery report',async()=>{const run=state.favoritesImport;download('organizer-recovery-'+state.account+'.json',JSON.stringify({summary:recoverySummary(state.videos,run,state.memberships),latestScan:run?.passSummary||null,knownPosts:state.videos.filter(v=>!v.excluded&&(!run?.observedIds?.includes(v.id))&&(v.favorite||v.lastFavoriteSeenAt||v.collectionDiscoveryIds?.length||v.source==='legacy-import')).map(v=>({id:v.id,favorite:v.favorite===true,favoriteObservation:v.favoriteObservation||null,nativeFavorite:v.nativeFavorite??null,nativeFavoriteCheckedAt:v.nativeFavoriteCheckedAt||null,nativeFavoriteEvidence:v.nativeFavoriteEvidence||null,favoriteConflict:v.favoriteConflict===true,collectionIds:v.collectionDiscoveryIds||[],availability:v.availability||'unverified',checkedAt:v.availabilityCheckedAt||null,error:v.availabilityError||null})),authorizesWrites:false},null,2));setNotice('Private recovery report exported.');}));
bind('save-sync-schedule',async()=>{if(state.busy||!state.account)return;const hours=Number($('sync-schedule').value);if(![0,24,168].includes(hours))return;syncSchedule={account:state.account,hours,nextDue:hours?Date.now()+hours*3600000:null,lastResult:'Not run yet'};await chrome.storage.local.set({favoritesSyncSchedule:syncSchedule});render();setNotice(hours?'Periodic Favorites scan enabled for this account; Chrome and your own active Favorites tab are required.':'Periodic Favorites scan disabled.');});
bind('export-membership-audit',()=>withTask('Export collection membership audit',async()=>{
  if(!state.membershipAudit?.summary)throw Error('Run the full read-only membership audit first.');
  const collections=state.memberships.map(x=>{const c=state.collections.find(c=>c.id===x.id);return {collectionId:x.id,name:c?.name||'',count:x.snapshot?.ids?.length??null,complete:x.snapshot?.complete===true,countMatched:membershipSnapshotMatches(x.snapshot,state.account,c),identityVerified:x.snapshot?.identityVerified===true,expectedCount:x.snapshot?.expectedCount??null,detailCount:x.snapshot?.detailCount??null,checkedAt:x.snapshot?.checkedAt,error:x.snapshot?.error||null,videoIds:x.snapshot?.ids||[],historicalSnapshot:x.historicalSnapshot||null};});
  download('tiktok-membership-audit-'+state.account+'.json',JSON.stringify({account:state.account,summary:state.membershipAudit.summary,collections,history:await list(state.account,'membershipHistory'),authorizesWrites:false},null,2));
  setNotice('Membership audit exported locally. Keep the file private.');
}));
bind('probe-tiktok-page',()=>withTask('Inspect selected TikTok page',async()=>{
  const r=await call('account');
  if(r.owner!==state.account)throw Error('The selected tab is not authenticated as the chosen own account.');
  setNotice('Selected TikTok tab verified for @'+r.owner+' · '+r.page+'. Read-only inspection only.');
}));
bind('start-favorites-import',()=>withTask('Collect TikTok Favorites',collectFavorites));
bind('fresh-favorites-retry',()=>withTask('Recover additional Favorites',async signal=>{
  const initial=cumulativeFavorites(state.videos,state.favoritesImport).everObserved;let last=initial,passes=0;
  for(let i=0;i<2;i++){
    if(signal.aborted)break;await ensureOwnFavorites(signal);await chrome.tabs.reload(state.tabId);await waitForTabComplete(state.tabId,signal);
    let recognized=false;for(let j=0;j<20&&!recognized;j++){if(signal.aborted)throw signal.reason;const info=await call('account').catch(()=>null);if(info?.owner===state.account&&info.profile===state.account)recognized=true;else await new Promise(r=>setTimeout(r,500));}
    if(!recognized)throw Error('Own profile not recognized after reload; stopped safely.');
    await collectFavorites(signal);if(signal.aborted)break;await reload(false);const current=cumulativeFavorites(state.videos,state.favoritesImport);passes++;if(current.latestCountMatched||current.everObserved<=last){last=current.everObserved;break;}last=current.everObserved;
  }
  if(!signal.aborted)setNotice('Finished '+passes+' fresh scan(s): '+(last-initial)+' additional directly observed IDs; '+last+' historical unique IDs. Current membership is not verified by the historical union.');
}));
bind('quick-import',()=>withTask('Collect visible new items',async signal=>{await ensureOwnFavorites(signal);const r=await call('favorites');const before=directlyObservedIds(state.videos,state.favoritesImport);const rows=r.videos;await mergeVideos(state.account,rows);const newCount=new Set(rows.filter(v=>!before.has(v.id)).map(v=>v.id)).size;setNotice(newCount+' new directly observed IDs from the visible list. This partial update does not establish completeness or mark missing posts.');}));
async function openRunner(kind){
  if(state.busy||runnerJob||!state.account||!state.tabId)return;
  if(kind==='analysis'&&!await permissions()){setNotice('Required local model/media permissions were not granted.',true);return;}
  const id=crypto.randomUUID(),key='processingJob:'+id;
  await chrome.storage.session.set({[key]:{account:state.account,tabId:state.tabId,kind,createdAt:Date.now()}});
  try{await chrome.windows.create({url:chrome.runtime.getURL('dashboard.html?job='+id),type:'popup',width:1050,height:820});$('runner-status').textContent='Processing window opened. You can close the main dashboard; leave the processing window and TikTok tab open.';}catch(e){await chrome.storage.session.remove(key);setNotice(errorText(e),true);}
}
bind('runner-import',()=>openRunner('favorites'));bind('runner-analysis',()=>openRunner('analysis'));bind('runner-sync-all',()=>openRunner('sync-all'));
$('legacy-file').addEventListener('change',()=>{const i=$('legacy-file'),f=i.files[0];i.value='';if(!f)return;withTask('Import legacy suggestions',async()=>{const r=parseLegacy(await readJson(f));if(!r.length)throw Error('No valid legacy video records found.');await mergeVideos(state.account,r);setNotice(r.length+' legacy records imported as unverified suggestions.');});});
$('migration-files').addEventListener('change',()=>{
  const input=$('migration-files'),files=[...input.files];input.value='';if(!files.length)return;
  withTask('Migrate previous Organizer data',async()=>{
    const r=await importMigrationFiles(files);
    setNotice('Migration complete. '+r.legacyVideos+' historical video records, '+r.exclusions+' exclusions, '+r.photos+' photo decisions, '+r.operations+' historical operations and '+r.legacyMemberships+' previous membership records imported. Historical classifications remain unverified.');
  });
});
$('backup-file').addEventListener('change',()=>{const i=$('backup-file'),f=i.files[0];i.value='';if(!f)return;withTask('Restore review-only backup',async()=>{await importBackup(state.account,await readJson(f));await invalidateModel('Backup imported');setNotice('Backup imported conservatively. Existing data was preserved; restored labels require fresh review.');});});
  $('archive-analysis-file').addEventListener('change',()=>{const i=$('archive-analysis-file'),f=i.files[0];i.value='';if(!f)return;withTask('Import historical archive analyses',async()=>{const s=await importArchiveAnalysis(state.account,await readJson(f));setNotice(s.added+' historical analyses imported · '+s.existing+' already present · '+s.unknown+' unknown posts skipped. No current evidence or labels changed.');});});
bind('queue-active',()=>withTask('Queue active scope',async()=>{
  const rows=state.videos.filter(v=>!v.excluded&&!v.confirmed&&!v.authentic&&v.favoriteObservation!=='not-seen-in-count-matched-scan').map(v=>({...v,status:'queued',error:''}));
  if(!rows.length)throw Error('No unprocessed active posts to queue.');
  await putMany(state.account,'video',rows);setNotice(rows.length+' active posts queued. Excluded items remain untouched.');
}));
bind('select-visible',()=>{const size=Number($('library-page-size').value)||30;for(const v of filterVideos(false).slice(state.libraryPage*size,(state.libraryPage+1)*size)){if(!v.excluded)state.selectedIds.add(v.id);}render();});
bind('clear-selection',()=>{state.selectedIds.clear();render();});
bind('queue-selected',()=>withTask('Queue selected items',async()=>{const selected=state.videos.filter(v=>state.selectedIds.has(v.id)&&!v.excluded);await putMany(state.account,'video',selected.map(v=>({...v,status:'queued',error:''})));state.selectedIds.clear();setNotice(selected.length+' selected items queued locally. No TikTok changes made.');}));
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
bind('retry-incomplete',()=>withTask('Queue incomplete or outdated source analyses',async()=>{
  const rows=state.videos.filter(v=>incompleteAnalysis(v,state.analysisKey)).map(v=>({...v,status:'queued',forceFullAnalysis:true,error:''}));
  await putMany(state.account,'video',rows);setNotice(rows.length+' incomplete or outdated analyses queued for fresh full evidence. Existing source records and confirmed labels retained; compatible complete analyses untouched.');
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
for(const id of ['library-media','library-collection','library-confidence','library-sort','library-view','library-page-size'])$(id).addEventListener('change',()=>{state.libraryPage=0;renderList(false);});
for(const id of ['review-sort','review-page-size'])$(id).addEventListener('change',()=>{state.reviewPage=0;renderList(true);});
$('collection-search').addEventListener('input',renderCollections);$('collection-sort').addEventListener('change',renderCollections);
document.addEventListener('keydown',e=>{if(state.page!=='review'||state.busy||$('media-preview').open||!e.altKey||Number($('review-page-size').value)!==1)return;const row=$('review-rows').querySelector('article');const target=e.key==='Enter'?row?.querySelector('.confirm-review'):e.key==='ArrowRight'?row?.querySelector('.skip-review'):e.key==='ArrowLeft'?$('review-prev'):null;if(target&&!target.disabled){e.preventDefault();target.click();}});
bind('save-settings',()=>{
  const next=Object.fromEntries(['ocr','vision','speech','deep'].map(k=>[k,$('setting-'+k).checked]));next.device=$('setting-device').value;
  next.batchLimit=$('setting-batch-limit').value;next.intervalSeconds=Number($('setting-interval').value);
  next.strategy=$('setting-strategy').value;
  withTask('Save local settings',async()=>{await put(state.account,'setting','preferences',{value:next});await invalidateModel('Analysis settings changed');setNotice('Settings saved. Reanalyze confirmed examples using the same mode before validating again.');});
});
bind('apply-language',async()=>{if(state.busy||runnerJob)return;await chrome.storage.local.set({uiLanguage:$('ui-language').value==='nl'?'nl':'en'});location.reload();});
async function deviceInfo(){let gpu=false;try{gpu=!!(await navigator.gpu?.requestAdapter());}catch{}const estimate=await navigator.storage.estimate();return {version:chrome.runtime.getManifest().version,logicalThreads:navigator.hardwareConcurrency||null,deviceMemoryGB:navigator.deviceMemory||null,webGPU:gpu,storageUsage:estimate.usage??null,storageQuota:estimate.quota??null,estimatedHeapBytes:performance.memory?.usedJSHeapSize??null};}
bind('check-device',async()=>{if(state.busy)return;$('check-device').disabled=true;try{const d=await deviceInfo();$('device-status').textContent=(d.logicalThreads??'Unknown')+' logical CPU threads · '+(d.deviceMemoryGB??'Unknown')+' GB browser-reported RAM · '+(d.webGPU?'WebGPU adapter available':'WebGPU unavailable')+' · '+Math.round((d.storageUsage||0)/1048576)+' MB local storage. Suggested: '+(d.webGPU?'GPU / WebGPU (CPU fallback)':'CPU / WASM')+', start with 10 items. Save settings to apply.';$('setting-device').value=d.webGPU?'webgpu':'wasm';$('setting-batch-limit').value='10';}catch(e){setNotice(errorText(e),true);}finally{$('check-device').disabled=state.busy;}});
bind('export-diagnostics',()=>withTask('Export local diagnostics',async()=>{const d=await deviceInfo();download('organizer-diagnostics.json',JSON.stringify({device:d,counts:{videos:state.videos.length,collections:state.collections.length,errors:state.videos.filter(v=>v.status==='error').length},import:state.favoritesImport?{status:state.favoritesImport.status,count:state.favoritesImport.count,expectedCount:state.favoritesImport.expectedCount,steps:state.favoritesImport.steps}:null,runs:state.batchRuns.map(r=>({status:r.status,processed:r.processed,analyzed:r.analyzed,unavailable:r.unavailable,failed:r.failed,startedAt:r.startedAt,finishedAt:r.finishedAt}))},null,2));setNotice('Diagnostic summary exported locally without account names or post contents.');},{account:false}));
bind('export-backup',()=>withTask('Export local backup',async()=>{const data=await exportAccount(state.account);download('organizer-backup-'+state.account+'.json',JSON.stringify(data,null,2));setNotice('Backup downloaded locally. Keep it private.');}));
bind('start-benchmark',()=>withTask('Freeze blind benchmark',async()=>{if(benchmark?.account===state.account&&!summarizeBenchmark(benchmark).complete)throw Error('Finish the existing benchmark before freezing another.');const excludedIds=benchmarkRuns.flatMap(r=>(r.items||[]).filter(i=>state.videos.some(v=>v.id===i.videoId&&v.sourceHash===i.sourceHash&&v.analysisKey===i.analysisKey)).map(i=>i.videoId));const run=await makeBenchmark({rows:state.videos,collections:state.collections,model:state.model,currentAnalysisKey:state.analysisKey,limit:Number($('benchmark-size').value),excludedIds});await put(state.account,'benchmark',run.id,run);setNotice('Benchmark frozen. Review the original content without opening normal suggestions.');}));
bind('export-benchmark',()=>withTask('Export benchmark',async()=>{if(!benchmark||benchmark.account!==state.account||!summarizeBenchmark(benchmark).complete)throw Error('Complete every blind decision before revealing predictions.');download('organizer-benchmark-'+benchmark.id+'.json',JSON.stringify({run:benchmark,summary:summarizeBenchmark(benchmark)},null,2));setNotice('Private benchmark report exported. It does not authorize TikTok changes.');}));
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
    const schedule=(await chrome.storage.local.get('favoritesSyncSchedule')).favoritesSyncSchedule;if(schedule?.account===target)await chrome.storage.local.remove('favoritesSyncSchedule');syncSchedule=null;
    await chrome.storage.local.remove('activeAccount');
    state.account='';state.selectedIds.clear();state.videos=[];state.collections=[];state.journal=[];state.legacyJournal=[];state.legacyMemberships=[];state.legacyExceptions=[];state.scopeExclusions=[];state.photoDecisions=[];state.memberships=[];state.batchRuns=[];state.legacyAudit=null;state.membershipAudit=null;state.favoritesImport=null;state.inventory=null;state.model=null;state.settings={...DEFAULT};
    benchmark=null;archivedByVideo.clear();$('account-input').value='';$('tab-select').value='';
    setNotice('Deleted all local Saved Organizer data for @'+target+'. TikTok was not changed. Downloaded backups and other exported files are not affected.');
  });
});
bind('export-results',()=>withTask('Export review CSV',async()=>{
  const rows=[['video_id','url','status','collection','confirmed','confidence','description','transcript','ocr','source_hash']];
  for(const v of state.videos){const c=state.collections.find(x=>x.id===(v.label||v.prediction?.collectionId));rows.push([v.id,v.url,v.status,c?.name||'',!!v.confirmed,currentConfidence(v)??'',v.description,v.transcript,v.ocr,v.sourceHash]);}
  download('organizer-review-'+state.account+'.csv','\uFEFF'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv');setNotice('Review CSV downloaded locally. Keep it private.');
}));
for(const [id,all] of [['test-text',false],['test-all',true]])bind(id,async()=>{
  if(state.busy)return;if(!await permissions({media:false})){setNotice('Model downloads were not permitted.',true);return;}
  await withTask('Test local AI models',signal=>handleModelTest(all,signal),{account:false});
});
$('build-info').textContent='Version '+chrome.runtime.getManifest().version+' · '+VERSION+' · '+Object.values(MODELS).map(m=>m.label).join(' / ');
(async()=>{
  $('ui-language').value=await initializeLanguage();
  const s=await chrome.storage.local.get('activeAccount');
  if(validOwner(s.activeAccount))await setAccount(s.activeAccount);else render();
  await tabs();
  if(query.get('page'))goto(query.get('page'));
  if(runnerJob){
    if(!/^[a-f0-9-]{36}$/.test(runnerJob))throw Error('Invalid processing job.');
    const key='processingJob:'+runnerJob,job=(await chrome.storage.session.get(key))[key];await chrome.storage.session.remove(key);
    if(!job||job.account!==state.account||Date.now()-job.createdAt>300000||!['favorites','analysis','scheduled-favorites','sync-all'].includes(job.kind))throw Error('Processing job expired or account changed. Start it again from Overview.');
    const tab=await chrome.tabs.get(job.tabId);if(!tab.url?.startsWith('https://www.tiktok.com/'))throw Error('The selected TikTok tab was closed or changed.');
    state.tabId=job.tabId;$('tab-select').value=String(job.tabId);render();document.title='Saved Organizer · Processing';
    const scheduled=job.kind==='scheduled-favorites';let completed=false;
    await withTask(job.kind==='analysis'?'Analyze saved items':job.kind==='sync-all'?'Sync all sources':'Collect TikTok Favorites',async signal=>{const info=await call('account');if(info.owner!==state.account)throw Error('The TikTok account does not match the confirmed account.');if(scheduled){const current=(await chrome.storage.local.get('favoritesSyncSchedule')).favoritesSyncSchedule;if(current?.account!==state.account||!current.hours)throw Error('Periodic sync was disabled.');await collectFavorites(signal,{scheduled:true});const run=await get(state.account,'favoritesImport','current');completed=usableFavoritesScan(run)&&!signal.aborted;}else return job.kind==='favorites'?collectFavorites(signal):job.kind==='sync-all'?syncAllSources(signal):runAnalysis(signal);});
    if(scheduled){const current=(await chrome.storage.local.get('favoritesSyncSchedule')).favoritesSyncSchedule;if(current?.account===job.account&&current.hours){await chrome.storage.local.set({favoritesSyncSchedule:{...current,lastResult:completed?'Finished visible scan':'Deferred or interrupted; retry when ready',nextDue:Date.now()+(completed?current.hours*3600000:1800000)}});}const self=await chrome.tabs.getCurrent();if(self?.id)await chrome.tabs.remove(self.id);}
  }
})().catch(e=>setNotice(errorText(e),true));

