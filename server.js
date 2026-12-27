import http from 'node:http';
import { openDb, createCharge, publicCharge } from './db.js';
const db=openDb();
const respond=(res,status,body)=>{res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(body));};
http.createServer(async(req,res)=>{
  try {
    const merchant=req.headers['x-merchant-id'];
    if(typeof merchant!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(merchant)) return respond(res,400,{error:'Valid X-Merchant-Id required'});
    if(req.method==='POST' && req.url==='/charges') {
      const key=req.headers['idempotency-key'];
      if(typeof key!=='string'||key.length<1||key.length>128) return respond(res,400,{error:'Idempotency-Key required (1–128 characters)'});
      let body=''; for await(const chunk of req){body+=chunk;if(body.length>4096)return respond(res,413,{error:'Body too large'});}
      let data; try { data=JSON.parse(body); } catch { return respond(res,400,{error:'Invalid JSON'}); }
      if(!data || !Number.isSafeInteger(data.amount)||data.amount<=0||typeof data.currency!=='string'||!/^[A-Z]{3}$/.test(data.currency)) return respond(res,400,{error:'amount must be a positive integer in minor units; currency must be three uppercase letters'});
      const result=createCharge(db,merchant,key,data.amount,data.currency);
      if(result.conflict)return respond(res,409,{error:'Key already used with different payment details'});
      if(process.env.TEST_CRASH==='after-commit') process.exit(93);
      return respond(res,result.created?201:200,publicCharge(result.row));
    }
    const match=req.url?.match(/^\/charges\/([0-9a-f-]{36})$/);
    if(req.method==='GET' && match){const row=db.prepare('SELECT * FROM charges WHERE id=? AND merchant=?').get(match[1],merchant);return row?respond(res,200,publicCharge(row)):respond(res,404,{error:'Not found'});}
    respond(res,404,{error:'Not found'});
  } catch(e){console.error(e);if(!res.headersSent)respond(res,500,{error:'Internal error'});}
}).listen(Number(process.env.PORT||3000),'127.0.0.1',()=>console.log('API listening'));
