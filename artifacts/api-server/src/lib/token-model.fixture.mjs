import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {runInNewContext} from 'node:vm';
const read = path=>readFileSync(new URL(path,import.meta.url),'utf8');
const fromTs = async src=>import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(src)).toString('base64'));
const backend=await fromTs(read('./payment-packages.ts'));
for(const flag of ['true','false']){
  const web=await fromTs(read('../../../doordoor/src/hosting-packages.ts').replace('import.meta.env.VITE_TOKEN_PACKS_ENABLED', JSON.stringify(flag)));
  const packs=web.HOSTING_PACKAGES;
  assert.deepEqual(packs.map(p=>p.price),flag==='true'?[2,5,10]:[2,6,10]);
  for(const pack of packs){
    const actual=flag==='true'?backend.tokenPack(pack.id):backend.getPaymentPackage(pack.id);
    assert.equal(actual.amountFils,pack.price*1000);
    assert.equal(actual.tokens??0,pack.tokens);
    if(flag==='true') assert.match(web.tokenLabel(pack.tokens,true),/رم/);
  }
}
const model=await fromTs(read('../games/spy/room-authority.ts'));
const now=Date.now(), room={activationId:'activation',status:'waiting',phase:'lobby',round:0,phaseVersion:0,hostId:'h',playersById:{h:{nickname:'Owner',score:0,online:true,lastSeenAt:now}},playerOrder:['h']};
const owner={id:'h',owner:true}, activation={request_id:'activation',host_id:'account',player_id:'h'};
const guests=[model.newGuest(),model.newGuest()];
for(const [i,g] of guests.entries())assert.equal(model.joinGuest(room,'Guest'+i,g,now),null);
assert.equal(model.roomActor(room,activation,'wrong',undefined,now),null);
const guest=model.roomActor(room,activation,undefined,guests[0].token,now);
const opts={activeHost:true,words:['word','other']};
assert.equal(model.applyCommand(room,guest,'start',null,now,opts),'FORBIDDEN');
assert.equal(model.applyCommand(room,owner,'start',null,now,opts),null);
assert.equal(room.round,1);
assert(!JSON.stringify(model.roomSnapshot(room,guest,now)).includes('guestHash'));
for(const accept of [true,false]){
  let sends=0;
  const window={SpyCore:{getWordPair(){}},SpyAccount:{request:async(url,opts)=>{
    const {value}=JSON.parse(opts.body);
    sends++;
    if(sends===2)assert.equal(value.expected,2);
    return {ok:true,json:async()=>sends===1?{confirm:2}:{ok:true}};
  }}};
  runInNewContext(read('../../../spy-game/public/spy-tokens.js'),{window,location:{search:'?code=01234'},document:{documentElement:{lang:'ar'}},crypto,AbortSignal,URLSearchParams,sessionStorage:{getItem:()=>null},confirm:()=>accept});
  for(const file of ['lobby','gameplay','finalresults']){
    for(const [,name] of read('../../../spy-game/public/spy-'+file+'.js').matchAll(/\bC\.(\w+)\(/g)){
      if (name!=='getWordPair') assert.equal(typeof window.SpyCore[name],'function',name);
    }
  }
  const play=window.SpyCore.startRound('01234','h',opts.words);
  if(accept)await play;
  else await assert.rejects(play,/CANCELLED/);
  assert.equal(sends,accept?2:1);
}
console.log('PASS: six checkout offers, Spy membership, start, guest redaction, confirm and cancel');
