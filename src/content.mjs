import {ownerKey,validOwner,validId,videoLink,collectionLink,exactAddition,mediaUrlAllowed as mediaAllowed} from './core.mjs';
const APP='tiktok-organizer-local-v1';
const favoriteDocumentId=crypto.randomUUID();
const origin='https://www.tiktok.com';
try{performance.setResourceTimingBufferSize(5000);}catch{}
const pause=ms=>new Promise(r=>setTimeout(r,ms));
function profileOwner(){
  const m=location.pathname.match(/^\/@([A-Za-z0-9._]+)\/?$/);
  return m?ownerKey(m[1]):null;
}
function ownHandle(){
  // Require an explicit own-profile navigation control, not the viewed profile or creator.
  const candidates=document.querySelectorAll('[data-e2e="profile-icon"] a[href], a[data-e2e="profile-icon"][href], [data-e2e="nav-profile"] a[href], a[data-e2e="nav-profile"][href], [data-e2e="profile-icon"]');
  const ids=new Set();
  for(const node of candidates){
    const href=node.getAttribute('href')||node.closest('a[href]')?.getAttribute('href')||node.querySelector('a[href]')?.getAttribute('href');
    if(!href)continue;
    try{const u=new URL(href,origin),m=u.pathname.match(/^\/@([A-Za-z0-9._]+)\/?$/);if(u.origin===origin&&m&&validOwner(m[1]))ids.add(ownerKey(m[1]));}catch{}
  }
  return ids.size===1?[...ids][0]:null;
}
function requireAccount(account,profile=false){
  if(document.querySelector('img[alt="Captcha"],#captcha-verify-image,[id="captcha_container"], [id="captcha-verify-container"]'))throw Error('TikTok CAPTCHA requires manual verification; processing paused.');
  const a=ownerKey(account),own=ownHandle();
  if(!validOwner(a)||own!==a||(profile&&profileOwner()!==a))throw Error('Open your own TikTok profile and confirm you are signed in as @'+a+'. The own-profile navigation control must match.');
}
function scopedCards(){
  // Restrict to explicit TikTok favorite grid containers; never search entire page.
  const nodes=[...document.querySelectorAll('[data-e2e="favorite-item-list"],[data-e2e="favorites-item-list"],[data-e2e="favourite-item-list"],[data-e2e="user-favorite-list"],[data-e2e="user-favourite-list"]')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
  if(nodes.length!==1)throw Error('Favorites grid not recognized. Open Favorites on your own TikTok profile and retry.');
  return nodes[0];
}
function favoriteCards(grid,known=null){
  const seen=new Map();
  const checkedAt=new Date().toISOString();
  for(const a of grid.querySelectorAll('a[href]')){
    let raw;try{raw=new URL(a.getAttribute('href'),origin);}catch{continue;}
    if(raw.origin!==origin)continue;
    const v=videoLink(raw.href);if(!v)continue;
    if(known?.has(v.id))continue;
    const creator=raw.pathname.match(/^\/@([A-Za-z0-9._]+)\/(?:video|photo)\//)?.[1]||'';
    const image=a.querySelector('img');
    const description=String(image?.getAttribute('alt')||a.getAttribute('aria-label')||a.getAttribute('title')||a.textContent||'').trim().slice(0,2000);
    seen.set(v.id,{...v,description,creator,mediaType:v.mediaType==='unknown'?'video':v.mediaType,favorite:true,source:'visible-favorites',metadataSource:'visible-dom',sourceCheckedAt:checkedAt,authentic:false});
  }
  return [...seen.values()];
}
function favoriteCardIds(grid){
  const ids=new Set();for(const a of grid.querySelectorAll('a[href]')){try{const u=new URL(a.getAttribute('href'),origin),v=u.origin===origin&&videoLink(u.href);if(v)ids.add(v.id);}catch{}}
  return ids;
}
function safeLoadedTarget(grid,root,top,viewport,maxTop){
  // Only jump through the continuously rendered card area. Virtual-list
  // spacer elements are not post cards and must never count as coverage.
  const originY=root===document.scrollingElement?0:root.getBoundingClientRect().top+root.clientTop;
  const intervals=[];
  for(const a of grid.querySelectorAll('a[href]')){try{const u=new URL(a.getAttribute('href'),origin);if(u.origin!==origin||!videoLink(u.href))continue;const r=a.getBoundingClientRect();if(r.height>0&&r.width>0)intervals.push([r.top-originY+top,r.bottom-originY+top]);}catch{}}
  intervals.sort((a,b)=>a[0]-b[0]);let end=top+viewport;
  for(const [start,stop] of intervals){if(stop<top)continue;if(start>end+viewport*.25)break;end=Math.max(end,stop);}
  return Math.min(maxTop,Math.max(top,end-viewport*.5));
}
function favoriteScrollRoot(grid){
  for(let node=grid;node&&node!==document.body&&node!==document.documentElement;node=node.parentElement){
    const style=getComputedStyle(node),overflow=style.overflowY;
    if((overflow==='auto'||overflow==='scroll'||overflow==='overlay')&&node.scrollHeight>node.clientHeight+8)return node;
  }
  return document.scrollingElement||document.documentElement;
}
function favoriteExpectedCount(){
  // Only the explicit Favorites sub-tab is a usable count, not the profile's video count.
  const tabs=[...document.querySelectorAll('[data-e2e="sub-tab-posts"]')];
  if(tabs.length!==1)return null;
  const tab=tabs[0],parent=tab.parentElement;
  if(!parent?.querySelector('[data-e2e="sub-tab-collections"]'))return null;
  const m=String(tab.textContent||'').trim().match(/^(?:Posts|Berichten|Video(?:s|'s)?)\s+([\d.,\s]+)$/i);
  if(!m)return null;
  const n=Number(m[1].replace(/[.,\s]/g,''));
  return Number.isSafeInteger(n)&&n>=0?n:null;
}
function waitForFavoriteGrid(grid,quietMs=900,maxMs=6000){
  return new Promise(resolve=>{
    let quietTimer,hardTimer,finished=false;
    const observer=new MutationObserver(()=>{clearTimeout(quietTimer);quietTimer=setTimeout(finish,quietMs);});
    function finish(){if(finished)return;finished=true;clearTimeout(quietTimer);clearTimeout(hardTimer);observer.disconnect();resolve();}
    // Image loading, animation and style changes do not mean new post IDs.
    observer.observe(grid,{childList:true,subtree:true,attributes:true,attributeFilter:['href']});
    quietTimer=setTimeout(finish,quietMs);hardTimer=setTimeout(finish,maxMs);
  });
}
function favorites(account){
  requireAccount(account,true);
  const grid=scopedCards();
  return {videos:favoriteCards(grid),complete:false,source:'visible-favorites',visibility:document.visibilityState};
}
async function openFavorites(account){
  requireAccount(account,true);
  try{scopedCards();return {opened:true,expectedCount:favoriteExpectedCount()};}catch{}
  const postControls=[...document.querySelectorAll('[data-e2e="sub-tab-posts"]')];
  if(postControls.length===1){postControls[0].click();for(let i=0;i<24;i++){requireAccount(account,true);try{scopedCards();return {opened:true,expectedCount:favoriteExpectedCount()};}catch{}await pause(250);}}
  const nav=[...document.querySelectorAll('[data-e2e="favorites-tab"]')];
  if(nav.length!==1)throw Error('Open the Favorites tab on your own profile manually.');
  const control=nav[0].closest('[role="tab"],button')||nav[0];control.click();
  for(let i=0;i<40;i++){requireAccount(account,true);try{scopedCards();return {opened:true,expectedCount:favoriteExpectedCount()};}catch{}await pause(250);}
  throw Error('Favorites did not load. Check the TikTok tab, then retry.');
}
async function openCollections(account){
  requireAccount(account,true);
  try{const c=collectionCards(account);if(c.cards.length||c.reported===0)return {opened:true,cards:c.cards.length,reported:c.reported};}catch{}
  await openFavorites(account);
  const controls=[...document.querySelectorAll('[data-e2e="sub-tab-collections"]')];if(controls.length!==1)throw Error('Open Favorites > Collections in TikTok and retry.');
  controls[0].scrollIntoView({block:'center',behavior:'instant'});await pause(200);requireAccount(account,true);controls[0].click();
  let detail='Collections page not selected.';
  for(let i=0;i<60;i++){requireAccount(account,true);try{const c=collectionCards(account);if(c.cards.length||c.reported===0)return {opened:true,cards:c.cards.length,reported:c.reported};}catch(e){detail=String(e.message||e);}await pause(250);}
  throw Error('Collections did not load automatically. Click Favorites > Collections in the TikTok tab, then retry Sync collections. '+detail);
}
async function collectionStep(account){
  requireAccount(account,true);const before=collectionCards(account);
  const grids=[...document.querySelectorAll('[data-e2e="collection-item-list"]')].filter(e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden');
  if(before.reported===before.cards.length||grids.length!==1)return {cards:before.cards.length,reported:before.reported,done:true};
  const grid=grids[0],root=favoriteScrollRoot(grid),top=root.scrollTop,max=Math.max(0,root.scrollHeight-root.clientHeight);
  if(top>=max-4&&max>8){root.scrollTo({top:Math.max(0,max-Math.max(32,root.clientHeight*.65)),behavior:'instant'});await pause(300);requireAccount(account,true);}
  root.scrollTo({top:max,behavior:'instant'});await waitForFavoriteGrid(grid,1500,5000);requireAccount(account,true);
  const after=collectionCards(account);return {cards:after.cards.length,reported:after.reported,done:after.reported===after.cards.length,advanced:after.cards.length>before.cards.length||root.scrollHeight-root.clientHeight>max+4};
}
async function favoritesStart(account,resume=null){
  requireAccount(account,true);
  const grid=scopedCards(),root=favoriteScrollRoot(grid),pageKey=location.pathname+location.search;
  const canResume=!!(resume&&resume.pageKey===pageKey&&resume.documentId===favoriteDocumentId&&['paused','running','interrupted'].includes(resume.status)&&Math.abs(root.scrollTop-resume.scrollTop)<=8&&Math.abs(root.clientHeight-resume.clientHeight)<=8);
  // Only continue a pass in the same live document. After reload, recount from the top.
  if(!canResume)root.scrollTo({top:0,behavior:'instant'});
  await pause(150);
  requireAccount(account,true);
  return {account:ownerKey(account),pageKey,documentId:favoriteDocumentId,scrollTop:root.scrollTop,scrollHeight:root.scrollHeight,clientHeight:root.clientHeight,resumed:canResume,expectedCount:favoriteExpectedCount()};
}
async function favoritesStep(account,checkpoint={}){
  requireAccount(account,true);
  if(checkpoint.scheduled&&document.visibilityState!=='visible')throw Error('Scheduled scan paused: TikTok page is no longer visible.');
  const pageKey=location.pathname+location.search;
  if(checkpoint.pageKey&&checkpoint.pageKey!==pageKey)throw Error('TikTok Favorites page changed. Reopen your own Favorites page before resuming.');
  if(checkpoint.documentId&&checkpoint.documentId!==favoriteDocumentId)throw Error('TikTok document changed. Resume to recount from the top without losing saved items.');
  const grid=scopedCards(),root=favoriteScrollRoot(grid),beforeHeight=root.scrollHeight,viewport=Math.max(1,root.clientHeight||innerHeight),beforeTop=root.scrollTop;
  const known=new Set(Array.isArray(checkpoint.observedIds)?checkpoint.observedIds.filter(validId):[]),beforeIds=favoriteCardIds(grid),before=favoriteCards(grid,known);
  // Fast traversal is permitted only when the rendered grid contains all IDs
  // already observed in this pass. If any disappear after a jump, rewind and
  // permanently use conservative overlapping viewport steps for this pass.
  let conservative=checkpoint.conservative===true,fast=!conservative&&beforeIds.size>=64&&[...known].every(id=>beforeIds.has(id)),maxTop=Math.max(0,beforeHeight-viewport);
  const normalTarget=Math.min(maxTop,beforeTop+Math.max(1,Math.floor(viewport*.75))),loadedTarget=fast?safeLoadedTarget(grid,root,beforeTop,viewport,maxTop):normalTarget;
  fast=fast&&loadedTarget>normalTarget+8;
  let target=fast?loadedTarget:normalTarget;
  if(target>beforeTop+2)root.scrollTo({top:target,behavior:'instant'});
  await waitForFavoriteGrid(grid,target>=maxTop-8?600:180,6000);
  requireAccount(account,true);
  let afterGrid=scopedCards(),afterRoot=favoriteScrollRoot(afterGrid),afterIds=favoriteCardIds(afterGrid),rewound=false;
  if(fast&&[...beforeIds].some(id=>!afterIds.has(id))){
    conservative=true;fast=false;rewound=true;afterRoot.scrollTo({top:Math.min(beforeTop,Math.max(0,afterRoot.scrollHeight-afterRoot.clientHeight)),behavior:'instant'});
    await waitForFavoriteGrid(afterGrid,600,6000);requireAccount(account,true);afterGrid=scopedCards();afterRoot=favoriteScrollRoot(afterGrid);
  }
  let after=favoriteCards(afterGrid,known);
  const collectBatch=()=>{const batch=new Map();for(const video of [...before,...after])if(!known.has(video.id))batch.set(video.id,video);return batch;};
  let batch=collectBatch(),height=afterRoot.scrollHeight,top=afterRoot.scrollTop,clientHeight=Math.max(1,afterRoot.clientHeight||innerHeight),atBottom=top+clientHeight>=height-8;
  if(atBottom&&batch.size===0){
    // TikTok can append another page several seconds after the first bottom signal.
    // Require a longer quiet window before counting an empty end-of-list round.
    const matched=Number.isSafeInteger(checkpoint.initialExpectedCount)&&!checkpoint.countChanged&&known.size===checkpoint.initialExpectedCount&&favoriteExpectedCount()===checkpoint.initialExpectedCount;
    await waitForFavoriteGrid(afterGrid,matched?1200:4000,12000);
    requireAccount(account,true);
    afterGrid=scopedCards();afterRoot=favoriteScrollRoot(afterGrid);after=favoriteCards(afterGrid,known);batch=collectBatch();
    height=afterRoot.scrollHeight;top=afterRoot.scrollTop;clientHeight=Math.max(1,afterRoot.clientHeight||innerHeight);atBottom=top+clientHeight>=height-8;
  }
  // An unchanged scroll position does not fire another scroll event. TikTok can
  // stall at an apparent bottom even though its own counter says more exist.
  // Re-arm ordinary lazy loading by moving away from the bottom and returning.
  const expected=favoriteExpectedCount();
  let rearmed=false;
  if(!rewound&&atBottom&&batch.size===0&&Number.isSafeInteger(expected)&&known.size<expected&&height>clientHeight+8){
    const observed=new Map([...before,...after].map(v=>[v.id,v]));
    afterRoot.scrollTo({top:Math.max(0,top-Math.max(32,Math.round(clientHeight*.65))),behavior:'instant'});
    await pause(450);requireAccount(account,true);
    afterGrid=scopedCards();afterRoot=favoriteScrollRoot(afterGrid);
    for(const v of favoriteCards(afterGrid,known))observed.set(v.id,v);
    // Return only to the old bottom; do not jump over newly appended rows.
    afterRoot.scrollTo({top:Math.min(top,Math.max(0,afterRoot.scrollHeight-afterRoot.clientHeight)),behavior:'instant'});
    await waitForFavoriteGrid(afterGrid,4000,12000);requireAccount(account,true);
    afterGrid=scopedCards();afterRoot=favoriteScrollRoot(afterGrid);after=favoriteCards(afterGrid,known);
    for(const v of after)observed.set(v.id,v);
    batch=new Map([...observed].filter(([id])=>!known.has(id)));
    height=afterRoot.scrollHeight;top=afterRoot.scrollTop;clientHeight=Math.max(1,afterRoot.clientHeight||innerHeight);atBottom=top+clientHeight>=height-8;rearmed=true;
  }
  const previousHeight=Number.isFinite(checkpoint.scrollHeight)?checkpoint.scrollHeight:beforeHeight;
  const idleRounds=!rewound&&atBottom&&batch.size===0&&height<=previousHeight+2?(Number(checkpoint.idleRounds)||0)+1:0;
  const recoveryRounds=(Number(checkpoint.recoveryRounds)||0)+Number(rearmed);
  if(location.pathname+location.search!==pageKey)throw Error('TikTok Favorites page changed during the scan.');
  return {account:ownerKey(account),pageKey,documentId:favoriteDocumentId,videos:[...batch.values()],scrollTop:top,scrollHeight:height,clientHeight,atBottom,idleRounds,rearmed,recoveryRounds,conservative,fast,rewound,visibility:document.visibilityState,done:idleRounds>=3,visibleCount:favoriteCardIds(afterGrid).size,expectedCount:favoriteExpectedCount(),source:'visible-favorites',checkedAt:new Date().toISOString()};
}
function collectionCards(account){
  requireAccount(account,true);
  const cards=[];
  for(const a of document.querySelectorAll('a[href*="/collection/"]')){
    let c;try{c=collectionLink(new URL(a.getAttribute('href'),origin).href);}catch{continue;}
    if(!c||c.owner!==ownerKey(account)||a.closest('header,nav,aside,[data-e2e="inbox-list"]'))continue;
    const m=String(a.textContent||'').trim().match(/(\d[\d,.]*)\s+(?:videos?|video's)\s*$/i);
    if(!m)throw Error('Collection count not visible. Use TikTok in English or Dutch.');
    const count=Number(m[1].replace(/[,.]/g,''));
    if(!Number.isSafeInteger(count))throw Error('Invalid collection count');
    cards.push({...c,name:c.slug,count});
  }
  if(new Set(cards.map(x=>x.id)).size!==cards.length)throw Error('Duplicate collection cards');
  const label=[...document.querySelectorAll('button,[role="tab"]')].map(x=>String(x.textContent||'').trim()).find(x=>/^(?:Collections|Collecties)\s+\d+$/i.test(x));
  const reported=label?Number(label.match(/\d+$/)[0]):null;
  return {cards,reported};
}
function observedRequest(path,collectionId=null){
  const urls=performance.getEntriesByType('resource').map(e=>{try{return new URL(e.name);}catch{return null;}}).filter(u=>u?.origin===origin&&u.pathname===path&&(!collectionId||u.searchParams.get('collectionId')===collectionId));
  return urls.at(-1)||null;
}
async function json(url){
  if(url.origin!==origin)throw Error('Unexpected origin');
  const r=await fetch(url.href,{method:'GET',credentials:'include',cache:'no-store',redirect:'error',headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw Error('TikTok HTTP '+r.status);
  const raw=await r.text();
  if(/^\s*</.test(raw)){const doc=new DOMParser().parseFromString(raw,'text/html');if(doc.querySelector('img[alt="Captcha"],#captcha-verify-image,#captcha_container,#captcha-verify-container'))throw Error('TikTok CAPTCHA requires manual verification; processing paused.');throw Error('Unexpected HTML response; native read stopped');}
  const j=JSON.parse(raw);if(Number(j?.status_code??j?.statusCode)!==0)throw Error('TikTok did not return valid collection data');return j;
}
async function inventory(account){
  const {cards,reported}=collectionCards(account), source=observedRequest('/api/user/collection_list/');
  const base={account:ownerKey(account),ownProfile:true,cards,reported,api:[],apiTotal:null,complete:false,checkedAt:new Date().toISOString()};
  if(!source||!source.searchParams.has('cursor'))return {...base,error:'Native collection list request not observed. Reopen Favorites > Collections.'};
  let cursor='0',total=null;
  const seen=new Set(),api=[];
  try{
    for(let i=0;i<100;i++){
      requireAccount(account,true);
      const u=new URL(source.href);u.searchParams.set('cursor',cursor);
      const j=await json(u),batch=j.collectionList??j.collection_list??j.data?.collectionList??j.data?.collection_list,more=j.hasMore??j.has_more,next=String(j.cursor??j.next_cursor??j.nextCursor??''),n=Number(j.total??j.total_count??j.totalCount);
      if(!Array.isArray(batch)||typeof more!=='boolean'||!Number.isSafeInteger(n)||n<0||(total!==null&&total!==n))throw Error('Invalid collection pagination');
      total=n;
      for(const row of batch){
        const rawId=row.collectionId??row.collection_id??'',id=typeof rawId==='string'||Number.isSafeInteger(rawId)?String(rawId):'',name=String(row.name??row.collectionName??row.collection_name??''),count=Number(row.total??row.videoCount??row.video_count??row.itemCount??row.item_count);
        if(!validId(id)||!name||seen.has(id)||!Number.isSafeInteger(count)||count<0)throw Error('Invalid or duplicate collection identity');
        seen.add(id);api.push({id,name,count});
      }
      if(!more){
        requireAccount(account,true);
        const exact=api.length===total&&reported===total&&cards.length===total&&cards.every(c=>api.some(x=>x.id===c.id&&x.name===c.name&&x.count===c.count));
        return {...base,api,apiTotal:total,complete:exact,checkedAt:new Date().toISOString(),error:exact?null:'Collection inventory is incomplete or disagrees with visible cards.'};
      }
      if(!batch.length||! /^\d+$/.test(next)||BigInt(next)<=BigInt(cursor))throw Error('Collection pagination stalled');
      cursor=next;await pause(250);
    }
    throw Error('Collection page limit reached');
  }catch(e){return {...base,api,apiTotal:total,error:String(e.message||e)};}
}
function route(account,collectionId){
  requireAccount(account);
  const c=collectionLink(location.href);
  if(!c||c.owner!==ownerKey(account)||c.id!==collectionId)throw Error('Open the exact existing collection on your own account.');
  const h=[...document.querySelectorAll('h1,h2,h3')].map(e=>e.textContent.trim());
  if(!h.includes(c.slug)||!h.some(x=>/^(?:created by|gemaakt door)\s+/i.test(x)&&ownerKey(x.replace(/^(?:created by|gemaakt door)\s+/i,''))===c.owner))throw Error('Collection name and owner cannot be verified on this page.');
  return c;
}
async function members(account,collectionId){
  const c=route(account,collectionId),source=observedRequest('/api/collection/item_list/',collectionId);
  if(!source||!source.searchParams.has('cursor'))throw Error('Native collection member request not observed. Reload the exact collection.');
  let cursor='0';const ids=[],seen=new Set();
  for(let i=0;i<100;i++){
    route(account,collectionId);
    const u=new URL(source.href);u.searchParams.set('cursor',cursor);
    const j=await json(u),batch=j.itemList??j.item_list??[],more=j.hasMore??j.has_more,next=String(j.cursor??j.next_cursor??'');
    if(!Array.isArray(batch)||typeof more!=='boolean')throw Error('Invalid member response');
    for(const v of batch){const raw=v.id??v.item_id??'',id=typeof raw==='string'||Number.isSafeInteger(raw)?String(raw):'';if(!validId(id)||seen.has(id))throw Error('Invalid or duplicate member ID');seen.add(id);ids.push(id);}
    if(!more){
      route(account,collectionId);
      // A separate native detail count is required, not the POST response or DOM count.
      const detailSource=observedRequest('/api/collection/detail/',collectionId);
      const d=new URL('/api/collection/detail/',origin);
      const context=detailSource||source;
      for(const k of ['aid','language','region','priority_region','from_page'])if(context.searchParams.has(k))d.searchParams.set(k,context.searchParams.get(k));
      d.searchParams.set('collectionId',collectionId);
      const j2=await json(d),info=j2.collectionInfo??j2.data?.collectionInfo;
      if(String(info?.collectionId)!==collectionId||String(info?.name)!==c.slug||Number(info?.total)!==ids.length)throw Error('Independent collection detail count disagrees');
      route(account,collectionId);
      return {account:c.owner,collectionId,ids,complete:true,identityVerified:true,collectionName:c.slug,detailCount:ids.length,pages:i+1,checkedAt:new Date().toISOString()};
    }
    if(!batch.length||!/^\d+$/.test(next)||BigInt(next)<=BigInt(cursor))throw Error('Member pagination stalled');
    cursor=next;await pause(250);
  }
  throw Error('Member page limit reached');
}
async function auditMembers(account,collectionId,expectedName,expectedCount,exactRoute=false){
  requireAccount(account);
  const active=collectionLink(location.href);
  if(!active||active.owner!==ownerKey(account))throw Error('Open one of your own existing collection pages before starting the membership audit.');
  if(!validId(collectionId)||typeof expectedName!=='string'||!Number.isSafeInteger(expectedCount)||expectedCount<0)throw Error('Invalid collection audit request.');
  if(exactRoute&&route(account,collectionId).slug!==expectedName)throw Error('Exact collection name mismatch');
  let source=observedRequest('/api/collection/item_list/',active.id);
  for(let i=0;!source&&i<40;i++){requireAccount(account);await pause(250);source=observedRequest('/api/collection/item_list/',active.id);}
  if(!source||!source.searchParams.has('cursor'))throw Error('TikTok did not load a native member-list request. Reload one existing collection and retry.');
  let cursor='0';const ids=[],seen=new Set();
  for(let i=0;i<100;i++){
    requireAccount(account);
    if(exactRoute)route(account,collectionId);
    const u=new URL(source.href);u.searchParams.set('collectionId',collectionId);u.searchParams.set('cursor',cursor);
    const j=await json(u),batch=j.itemList??j.item_list??[],more=j.hasMore??j.has_more,next=String(j.cursor??j.next_cursor??'');
    if(!Array.isArray(batch)||typeof more!=='boolean')throw Error('Invalid native member response for '+expectedName);
    for(const v of batch){const raw=v.id??v.item_id??'',id=typeof raw==='string'||Number.isSafeInteger(raw)?String(raw):'';if(!validId(id)||seen.has(id))throw Error('Invalid or duplicate member ID in '+expectedName);seen.add(id);ids.push(id);}
    if(!more){
      const detailSource=observedRequest('/api/collection/detail/',active.id),d=new URL('/api/collection/detail/',origin),context=detailSource||source;
      for(const k of ['aid','language','region','priority_region','from_page'])if(context.searchParams.has(k))d.searchParams.set(k,context.searchParams.get(k));
      d.searchParams.set('collectionId',collectionId);
      const detail=await json(d),info=detail.collectionInfo??detail.data?.collectionInfo;
      if(String(info?.collectionId)!==collectionId||String(info?.name)!==expectedName||!Number.isSafeInteger(Number(info?.total))||Number(info.total)<0)throw Error('Independent collection detail identity disagrees for '+expectedName);
      requireAccount(account);
      if(exactRoute)route(account,collectionId);
      const complete=ids.length===expectedCount&&Number(info.total)===ids.length;
      return {account:ownerKey(account),collectionId,ids,complete,identityVerified:true,checkedAt:new Date().toISOString(),expectedCount,detailCount:Number(info.total),collectionName:expectedName,pages:i+1,error:complete?null:'Membership count mismatch; observed '+ids.length+', profile '+expectedCount+', detail '+Number(info.total)+'; discovery evidence only.'};
    }
    if(!batch.length||!/^\d+$/.test(next)||BigInt(next)<=BigInt(cursor))throw Error('Member pagination stalled for '+expectedName);
    cursor=next;await pause(250);
  }
  throw Error('Member page limit reached for '+expectedName);
}
const firstMedia=x=>{const candidates=typeof x==='string'?[x]:Array.isArray(x)?x:x?.urlList??x?.UrlList??x?.url_list??[];return Array.isArray(candidates)?candidates.find(mediaAllowed)||null:null;};
function captions(item){
  const stack=[item],seen=new Set(),tracks=[];
  while(stack.length&&seen.size<10000){
    const v=stack.pop();if(!v||typeof v!=='object'||seen.has(v))continue;seen.add(v);
    if(Array.isArray(v.caption_infos))tracks.push(...v.caption_infos);
    if(Array.isArray(v.subtitleInfos))tracks.push(...v.subtitleInfos);
    for(const x of Object.values(v))if(x&&typeof x==='object')stack.push(x);
  }
  return tracks.map(t=>({language:String(t.language||t.language_code||''),url:t.url||t.Url||''})).filter(t=>mediaAllowed(t.url));
}
async function evidence(account,id,knownUrl=null){
  requireAccount(account);
  if(!validId(id))throw Error('Invalid video ID');
  const known=videoLink(knownUrl);const url=known?.id===id&&known.url.startsWith(origin+'/')?known.url:origin+'/@_/video/'+id;
  const res=await fetch(url,{credentials:'include',cache:'no-store',redirect:'follow',signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error('Video HTTP '+res.status);
  const html=await res.text();if(html.length>15000000)throw Error('Source HTML too large');
  const doc=new DOMParser().parseFromString(html,'text/html'),tag=doc.getElementById('__UNIVERSAL_DATA_FOR_REHYDRATION__');
  if(doc.querySelector('img[alt="Captcha"],#captcha-verify-image,#captcha_container,#captcha-verify-container'))throw Error('TikTok CAPTCHA requires manual verification; processing paused.');
  const link=videoLink(res.url);if(!link||link.id!==id||!link.url.startsWith(origin+'/'))throw Error('Source redirect does not match exact video identity');
  const detail=tag?JSON.parse(tag.textContent).__DEFAULT_SCOPE__?.['webapp.video-detail']:null,item=detail?.itemInfo?.itemStruct;
  if(String(item?.id)!==id||Number(detail?.statusCode??detail?.status_code??-1)!==0){const code=detail?.statusCode??detail?.status_code;throw Error('Exact TikTok source unavailable or does not match'+(Number.isSafeInteger(code)?' (native detail status '+code+')':''));}
  const creator=String(item.author?.uniqueId||'');
  if(!validOwner(creator)||(!link.url.startsWith(origin+'/@_/')&&!link.url.toLowerCase().startsWith(origin+'/@'+ownerKey(creator)+'/')))throw Error('Creator identity mismatch');
  const photos=Array.isArray(item.imagePost?.images)?item.imagePost.images:[];
  if(photos.length>35)throw Error('Carousel exceeds safe limit');
  const imageUrls=photos.map(p=>firstMedia(p.imageURL));
  const videoUrl=firstMedia(item.video?.playAddr)||firstMedia(item.video?.downloadAddr)||firstMedia(item.video?.PlayAddrStruct);
  const cover=firstMedia(item.video?.cover);
  requireAccount(account);
  return {id,creator,description:String(item.desc||'').slice(0,12000),mediaType:photos.length?'photo':item.video?'video':'unknown',photoCount:photos.length,imageUrls,videoUrl,cover,captionTracks:captions(item),checkedAt:new Date().toISOString(),resolvedUrl:link.url,authentic:true,collected:typeof item.collected==='boolean'?item.collected:null};
}
async function checkKnownPost(account,id,url){
  requireAccount(account);if(!validId(id))throw Error('Invalid video ID');
  try{const source=await evidence(account,id,url);return {id,availability:'available',checkedAt:source.checkedAt,resolvedUrl:source.resolvedUrl,creator:source.creator,mediaType:source.mediaType,collected:source.collected};}
  catch(e){requireAccount(account);const error=String(e.message||e),known=videoLink(url),exact=known?.id===id&&known.url.startsWith(origin+'/@')&&!known.url.startsWith(origin+'/@_/');if(/CAPTCHA|HTTP (?:401|403|429)|own TikTok profile|account/i.test(error))throw e;return {id,availability:exact&&/^Video HTTP (?:404|410)$/.test(error)?'unavailable':'unverified',checkedAt:new Date().toISOString(),error};}
}
// Public preview is read-only. No internal TikTok mutation endpoint is exposed.
chrome.runtime.onMessage.addListener((m,s,reply)=>{
  const dashboardSender=s.url?.startsWith(chrome.runtime.getURL('dashboard.html'));
  const popupSender=s.url?.startsWith(chrome.runtime.getURL('popup.html'))&&m.action==='pageContext';
  if(s.id!==chrome.runtime.id||m?.app!==APP||(!dashboardSender&&!popupSender))return;
  const actions={pageContext:()=>({owner:ownHandle(),profile:profileOwner(),page:location.pathname,post:videoLink(location.href)}),account:()=>{if(document.querySelector('img[alt="Captcha"],#captcha-verify-image,#captcha_container,#captcha-verify-container'))throw Error('TikTok CAPTCHA requires manual verification; processing paused.');return {owner:ownHandle(),profile:profileOwner(),page:location.pathname};},openFavorites:()=>openFavorites(m.account),openCollections:()=>openCollections(m.account),collectionStep:()=>collectionStep(m.account),favorites:()=>favorites(m.account),favoritesStart:()=>favoritesStart(m.account,m.resume||null),favoritesStep:()=>favoritesStep(m.account,m.checkpoint||{}),inventory:()=>inventory(m.account),members:()=>members(m.account,m.collectionId),auditMembers:()=>auditMembers(m.account,m.collectionId,m.name,m.count,m.exactRoute===true),evidence:()=>evidence(m.account,m.id,m.url),checkKnownPost:()=>checkKnownPost(m.account,m.id,m.url)};
  if(!Object.hasOwn(actions,m.action))return;
  Promise.resolve().then(actions[m.action]).then(data=>reply({ok:true,data}),e=>reply({ok:false,error:String(e.message||e)}));return true;
});

