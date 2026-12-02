const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawnSync}=require('node:child_process');
test('MSS workaround is scoped, idempotent and removes only its own rules',()=>{
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'platforma-mss-'));try{
const state=path.join(dir,'state.json'),mock=path.join(dir,'iptables');
fs.writeFileSync(state,JSON.stringify({FORWARD:[['-j','KEEP']],KEEP:[['-j','RETURN']]}));
fs.writeFileSync(mock,`#!/usr/bin/env python3
import os,sys,json
p=os.environ['MSS_STATE']; s=json.load(open(p)); a=sys.argv[1:]
assert a[:4]==['-w','10','-t','mangle'];a=a[4:]; op,c=a[:2];r=a[2:];code=0
if op=='-S':code=0 if c in s else 1
elif op=='-N':s[c]=[]
elif op=='-F':s[c]=[]
elif op=='-X':del s[c]
elif op=='-A':s[c].append(r)
elif op=='-I':s[c].insert(int(r[0])-1,r[1:])
elif op=='-C':code=0 if r in s.get(c,[]) else 1
elif op=='-D':s[c].remove(r)
else:raise Exception(op)
json.dump(s,open(p,'w'));sys.exit(code)
`,{mode:0o755});
const run=(action,...args)=>spawnSync('bash',['deploy/https-mss.sh',action,...args],{env:{...process.env,IPTABLES_BIN:mock,MSS_STATE:state},encoding:'utf8'});
for(let i=0;i<2;i++)assert.equal(run('apply','ens3','1360').status,0);
let s=JSON.parse(fs.readFileSync(state));assert.deepEqual(s.FORWARD,[['-j','PLATFORMA_HTTPS_MSS'],['-j','KEEP']]);
assert.deepEqual(s.PLATFORMA_HTTPS_MSS,[['-i','ens3','-p','tcp','--dport','443','--tcp-flags','SYN,RST','SYN','-j','TCPMSS','--set-mss','1360'],['-o','ens3','-p','tcp','--sport','443','--tcp-flags','SYN,RST','SYN','-j','TCPMSS','--set-mss','1360']]);
assert.equal(run('status').status,0);assert.notEqual(run('apply','ens3','9999').status,0);
assert.equal(run('remove').status,0);assert.equal(run('remove').status,0);
s=JSON.parse(fs.readFileSync(state));assert.deepEqual(s,{FORWARD:[['-j','KEEP']],KEEP:[['-j','RETURN']]});
}finally{fs.rmSync(dir,{recursive:true,force:true});}});
