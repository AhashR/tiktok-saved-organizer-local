import test from 'node:test';
import assert from 'node:assert/strict';
import {awaitOwnFavoritesProfile,requireVisibleFavoritesEnd} from '../src/favorites-guards.mjs';
import {favoritesCompletion} from '../src/core.mjs';
const account='demo.user',signal=()=>new AbortController().signal;
test('fresh retry stops immediately on a challenge or explicit access restriction',async()=>{
  for(const message of ['TikTok CAPTCHA requires manual verification; processing paused.','Verification timed out','HTTP 401','HTTP 403','HTTP 429','Unexpected HTML response','Selected tab is no longer on TikTok.','Unknown adapter error']){
    let calls=0,delays=0;
    await assert.rejects(awaitOwnFavoritesProfile(async()=>{calls++;throw Error(message);},account,signal(),{delay:async()=>{delays++;}}),e=>e.message===message);
    assert.equal(calls,1);assert.equal(delays,0);
  }
});
test('fresh retry distinguishes loading from an explicitly wrong account',async()=>{
  let calls=0,delays=0;
  const next=await awaitOwnFavoritesProfile(async()=>{calls++;if(calls===1)throw Error('Receiving end does not exist');return calls===2?{owner:null,profile:account}:{owner:account,profile:account};},account,signal(),{delay:async()=>{delays++;}});
  assert.equal(next.owner,account);assert.equal(calls,3);assert.equal(delays,2);
  calls=delays=0;
  await assert.rejects(awaitOwnFavoritesProfile(async()=>{calls++;return {owner:'other.user',profile:account};},account,signal(),{delay:async()=>{delays++;}}),/different account/);
  assert.equal(calls,1);assert.equal(delays,0);
});
test('profile wait is bounded and does not continue after cancellation',async()=>{
  const controller=new AbortController();let calls=0;
  await assert.rejects(awaitOwnFavoritesProfile(async()=>{calls++;controller.abort(Error('Paused by test'));return {owner:account,profile:account};},account,controller.signal),/Paused by test/);assert.equal(calls,1);
  calls=0;await assert.rejects(awaitOwnFavoritesProfile(async()=>{calls++;return {owner:null};},account,signal(),{attempts:3,delay:async()=>{}}),/not recognized/);assert.equal(calls,3);
});
test('a count match cannot authorize a hidden or inactive terminal scan',()=>{
  assert.equal(favoritesCompletion({count:6,expectedCount:6,countChanged:false}),'completed');
  for(const [step,tab] of [[{visibility:'hidden'},{active:true}],[{visibility:'visible'},{active:false}],[{}, {active:true}],[{visibility:'visible'},null]])assert.throws(()=>requireVisibleFavoritesEnd(step,tab),/not active and visible/);
  assert.doesNotThrow(()=>requireVisibleFavoritesEnd({visibility:'visible'},{active:true}));
});
