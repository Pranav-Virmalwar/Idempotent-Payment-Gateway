import {openDb,claim,fakeCharge,complete,retry} from './db.js';
const db=openDb(), leaseMs=Number(process.env.LEASE_MS||5000), interval=Number(process.env.POLL_MS||200);
console.log('Worker ready');
for (;;) {
  const row=claim(db,leaseMs);
  if(!row){await new Promise(r=>setTimeout(r,interval));continue;}
  try {
    if(process.env.TEST_CRASH==='after-claim') process.exit(91);
    fakeCharge(db,row);
    if(process.env.TEST_CRASH==='after-processor') process.exit(92);
    complete(db,row);
  } catch(e){console.error(e);retry(db,row);await new Promise(r=>setTimeout(r,interval));}
}
