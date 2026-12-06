chrome.action.onClicked.addListener(async()=>{
  const url=chrome.runtime.getURL('dashboard.html');
  const tabs=await chrome.tabs.query({url});
  if(tabs.length){await chrome.tabs.update(tabs[0].id,{active:true});if(tabs[0].windowId)await chrome.windows.update(tabs[0].windowId,{focused:true});}
  else await chrome.tabs.create({url});
});
chrome.runtime.onInstalled.addListener(({reason})=>{if(reason==='install')chrome.tabs.create({url:chrome.runtime.getURL('dashboard.html')});});
const ALARM='favorites-periodic-sync';
async function ensureAlarm(){if(!await chrome.alarms.get(ALARM))await chrome.alarms.create(ALARM,{periodInMinutes:15});}
chrome.runtime.onInstalled.addListener(()=>ensureAlarm().catch(()=>{}));
chrome.runtime.onStartup.addListener(()=>ensureAlarm().catch(()=>{}));
chrome.storage.onChanged.addListener((changes,area)=>{if(area==='local'&&changes.favoritesSyncSchedule)ensureAlarm().catch(()=>{});});
export async function scheduledScan(){
  const {favoritesSyncSchedule:s,activeAccount}=await chrome.storage.local.get(['favoritesSyncSchedule','activeAccount']);
  if(!s||![24,168].includes(s.hours)||s.account!==activeAccount||!/^[a-z0-9._]{1,40}$/.test(s.account)||Date.now()<(s.nextDue||0))return;
  const tabs=await chrome.tabs.query({active:true,lastFocusedWindow:true});const target=tabs.find(t=>{try{const u=new URL(t.url);return u.origin==='https://www.tiktok.com'&&u.pathname.replace(/\/$/,'')==='/@'+s.account;}catch{return false;}});
  if(!target){await chrome.storage.local.set({favoritesSyncSchedule:{...s,lastResult:'Due; waiting for active own Favorites tab',nextDue:Date.now()+900000}});return;}
  const dashboards=await chrome.tabs.query({});if(dashboards.some(t=>t.url?.startsWith(chrome.runtime.getURL('dashboard.html?job='))))return;
  const key='processingJob:'+crypto.randomUUID();await chrome.storage.session.set({[key]:{account:s.account,tabId:target.id,kind:'scheduled-favorites',createdAt:Date.now()}});
  await chrome.storage.local.set({favoritesSyncSchedule:{...s,lastResult:'Scheduled scan starting',nextDue:Date.now()+1800000}});
  try{await chrome.tabs.create({url:chrome.runtime.getURL('dashboard.html?job='+key.slice('processingJob:'.length)),active:false,windowId:target.windowId});}catch(e){await chrome.storage.session.remove(key);throw e;}
}
chrome.alarms.onAlarm.addListener(a=>{if(a.name===ALARM)scheduledScan().catch(()=>{});});

