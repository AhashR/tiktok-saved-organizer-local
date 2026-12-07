import {isSourceAccessBlock,validOwner} from './core.mjs';

// Only missing/temporarily loading controls may be polled after a normal page
// reload. A challenge, access restriction or different account is terminal.
export async function awaitOwnFavoritesProfile(probe,account,signal,{attempts=20,delay=ms=>new Promise(r=>setTimeout(r,ms))}={}){
  if(!validOwner(account))throw Error('Choose a valid TikTok account.');
  const check=()=>{if(signal?.aborted)throw signal.reason||Error('Paused by user.');};
  for(let i=0;i<attempts;i++){
    check();
    let info;
    try{info=await probe();}catch(e){check();const message=String(e?.message||e);if(isSourceAccessBlock(e)||!/Receiving end does not exist|Could not establish connection|message port closed/i.test(message))throw e;}
    check();
    if(info?.owner&&info.owner!==account)throw Error('Selected TikTok tab is signed in to a different account. Stop and confirm the matching account.');
    if(info?.owner===account&&info.profile===account)return info;
    if(i+1<attempts)await delay(500);
  }
  throw Error('Own profile not recognized after reload; stopped safely.');
}

// A numeric match alone is insufficient: a background page can throttle
// rendering. Never demote previous favorites on a hidden/inactive end-state.
export function requireVisibleFavoritesEnd(step,tab){
  if(step?.visibility!=='visible'||tab?.active!==true)throw Error('Favorites scan interrupted: the TikTok tab was not active and visible at the apparent end. Resume with that tab visible; all previously observed IDs are retained.');
}
