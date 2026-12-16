import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
if (!process.argv[2]) throw Error('Supply a standalone Spy checkout');
const dir=resolve(process.argv[2],'artifacts/spy-game/public');
const files=new Map();
function insert(name,from,to) {
  const path=resolve(dir,name), src=readFileSync(path,'utf8');
  if(src.includes(to))return;
  assert.equal(src.split(from).length,2,'Unexpected standalone version: '+name);
  files.set(path,src.replace(from,to));
}
for(const page of ['homepage','lobby','gameplay','finalresults']){
  const tag='<script src="spy-core.js"></script>';
  insert('spy-'+page+'.html',tag,tag+'\n<script src="spy-tokens.js"></script>');
}
insert('auth-guard.js','  let pendingAccount;', '  window.SpyAccount = { request };\n  let pendingAccount;');
insert('spy-homepage.js','Number(account.remainingMinutes||0)<=0','Number(account.remainingMinutes||0)<=0&&!account.tokenBalance&&!account.tokenGames?.includes("spy")');
const overlay=readFileSync(new URL('../artifacts/spy-game/public/spy-tokens.js', import.meta.url),'utf8');
const target=resolve(dir,'spy-tokens.js');
try {
  assert.equal(readFileSync(target,'utf8').replaceAll('\r',''),overlay.replaceAll('\r',''),'Review existing token script before replacing it');
} catch(error) {
  if(error.code!=='ENOENT')throw error;
  files.set(target,overlay);
}
for(const [path,contents] of files)writeFileSync(path,contents);
console.log('Standalone Spy files updated:',files.size);
