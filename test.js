import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDb} from './db.js';

test('concurrency, tenant isolation, retry, and worker crash recovery',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'pay-test-')), dbPath=join(dir,'db.sqlite');
  const port=31000+Math.floor(Math.random()*10000), base=`http://127.0.0.1:${port}`;
  const env={...process.env,DB_PATH:dbPath,PORT:String(port),LEASE_MS:'150',POLL_MS:'20'};
  const children=[];
  const start=(file,extra={})=>{const p=spawn(process.execPath,[file],{env:{...env,...extra},stdio:'ignore'});children.push(p);return p;};
  const waitFor=async(fn)=>{for(let n=0;n<150;n++){try{const x=await fn();if(x)return x;}catch{} await new Promise(r=>setTimeout(r,30));}throw Error('Timed out');};
  const post=(merchant,key,amount=100)=>fetch(base+'/charges',{method:'POST',headers:{'content-type':'application/json','x-merchant-id':merchant,'idempotency-key':key},body:JSON.stringify({amount,currency:'USD'})});
  try {
    let api=start('server.js',{TEST_CRASH:'after-commit'});
    await waitFor(async()=>{try{await fetch(base+'/');return true;}catch{return false;}});
    await assert.rejects(post('shop-a','same'));
    await new Promise(resolve=>api.on('exit',resolve)); assert.equal(api.exitCode,93);
    api=start('server.js');
    await waitFor(async()=>{try{await fetch(base+'/');return true;}catch{return false;}});
    const responses=await Promise.all(Array.from({length:10},()=>post('shop-a','same')));
    const bodies=await Promise.all(responses.map(r=>r.json()));
    assert.equal(responses.filter(r=>r.status===200).length,10);
    assert.equal(new Set(bodies.map(b=>b.id)).size,1);
    const fresh=await Promise.all(Array.from({length:10},()=>post('shop-c','fresh')));
    const freshBodies=await Promise.all(fresh.map(r=>r.json()));
    assert.equal(fresh.filter(r=>r.status===201).length,1);
    assert.equal(new Set(freshBodies.map(b=>b.id)).size,1);
    assert.equal((await post('shop-a','same',101)).status,409);
    const other=await (await post('shop-b','same')).json(); assert.notEqual(other.id,bodies[0].id);
    const db=openDb(dbPath);
    assert.equal(db.prepare('SELECT count(*) n FROM charges').get().n,3);
    const crashed=start('worker.js',{TEST_CRASH:'after-processor'});
    await new Promise(resolve=>crashed.on('exit',resolve));
    assert.equal(crashed.exitCode,92);
    assert.equal(db.prepare('SELECT count(*) n FROM processor_charges').get().n,1);
    const second=start('worker.js',{TEST_CRASH:'after-claim'});
    await new Promise(resolve=>second.on('exit',resolve)); assert.equal(second.exitCode,91);
    start('worker.js');
    await waitFor(()=>db.prepare("SELECT count(*) n FROM charges WHERE status='succeeded'").get().n===3);
    assert.equal(db.prepare('SELECT count(*) n FROM processor_charges').get().n,3);
    assert.ok(db.prepare('SELECT max(attempts) n FROM charges').get().n>=2);
    const fetched=await fetch(base+'/charges/'+bodies[0].id,{headers:{'x-merchant-id':'shop-b'}}); assert.equal(fetched.status,404);
    db.close(); api.kill();
  } finally {for(const p of children)if(p.exitCode===null)p.kill();await new Promise(r=>setTimeout(r,100));rmSync(dir,{recursive:true,force:true});}
});
