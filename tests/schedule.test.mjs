import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
test('periodic synchronization is opt-in, account-scoped, defers without the active own profile, and never switches tabs',async()=>{
  const event={addListener(){}},local={},session={},created=[];let active=[],all=[];
  const chrome={action:{onClicked:event},runtime:{onInstalled:event,onStartup:event,getURL:path=>'chrome-extension://fixture/'+path},storage:{onChanged:event,local:{get:async keys=>Object.fromEntries(keys.map(k=>[k,local[k]])),set:async values=>Object.assign(local,values)},session:{set:async values=>Object.assign(session,values),remove:async key=>delete session[key]}},alarms:{onAlarm:event},tabs:{query:async q=>q.active?active:all,create:async opts=>{created.push(opts);return {id:99};}}};
  const code=(await readFile(new URL('../public/background.js',import.meta.url),'utf8')).replace('export async function scheduledScan','async function scheduledScan');
  const scan=new Function('chrome',code+'\nreturn scheduledScan;')(chrome);
  await scan();assert.equal(created.length,0);
  local.activeAccount='demo.user';local.favoritesSyncSchedule={account:'other.user',hours:24,nextDue:1};await scan();assert.equal(created.length,0);
  local.favoritesSyncSchedule={account:'demo.user',hours:24,nextDue:1};active=[{id:2,windowId:3,url:'https://www.tiktok.com/@other.user'}];await scan();assert.equal(created.length,0);assert.match(local.favoritesSyncSchedule.lastResult,/waiting/);
  local.favoritesSyncSchedule.nextDue=1;active=[{id:2,windowId:3,url:'https://www.tiktok.com/@demo.user'}];all=[{url:'chrome-extension://fixture/dashboard.html?job=already'}];await scan();assert.equal(created.length,0);
  all=[];await scan();assert.equal(created.length,1);assert.equal(created[0].active,false);assert.equal(created[0].windowId,3);const job=Object.values(session)[0];assert.equal(job.account,'demo.user');assert.equal(job.tabId,2);assert.equal(job.kind,'scheduled-favorites');assert.ok(local.favoritesSyncSchedule.nextDue>Date.now());
});
