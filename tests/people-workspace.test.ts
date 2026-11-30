import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { openDatabase } from "../lib/db";
import { setSetting } from "../lib/sql";
import { peopleSnapshot, queuedPeople, discoverSnapshot } from "../lib/people-workspace/store";
import { localSearch } from "../lib/people-workspace/search";
import { Insights } from "../components/people-workspace/insights";
import type { PoolFile } from "../lib/network5";
const now=new Date("2026-11-30T09:00:00Z");
function fixture(){
 const db=openDatabase(":memory:");
 for(let i=1;i<=6;i++)db.prepare("INSERT INTO people(id,name,handle,profile_url,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(i,"Fixture "+i,"fixture"+i,"https://x.com/fixture"+i,"2026-11-20","2026-11-20");
 for(const [id,queue] of [[1,"to_reply"],[2,"dormant"],[3,"to_reply"],[4,"waiting"]] as const) db.prepare("INSERT INTO people_flow(person_id,queue,post_id,post_text,post_url,last_reply_at,post_created_at,entered_on) VALUES (?,?,?,?,?,?,?,?)").run(id,queue,String(100+id),"A saved post","https://x.com/fixture"+id+"/status/"+(100+id),"2026-11-25","2026-11-25","2026-11-25");
 db.prepare("INSERT INTO taste_signals(signal,handle,reason,at,blocked) VALUES ('skip','fixture3','Never show this person','2026',1)").run();
 db.prepare("INSERT INTO content_journal(day,body,created_at,updated_at) VALUES ('2026-11-30','Knowledge fixture needle','2026','2026')").run();
 db.prepare("INSERT INTO people_history(person_id,action,text,at) VALUES (1,'i_replied','Exact saved reply','2026-11-30T10:00:00+05:30')").run();
 db.prepare("INSERT INTO cadence_exchanges(person_id,exchange_date,side,kind,note) VALUES (1,'2026-11-30','vb','reply','Exact saved reply')").run();
 db.prepare("INSERT INTO cadence(person_id,status,stage) VALUES (6,\'subscribed\',\'conversation\')").run();
 db.prepare("INSERT INTO people_flow(person_id,queue,post_id,post_text,post_url,post_created_at,entered_on) VALUES (6,\'to_reply\',\'106\',\'Stored post\',\'https://x.com/fixture6/status/106\',\'2026-11-29\',\'2026-11-29\')").run();
 return db;
}
test("read-only projection preserves IDs and excludes historical, dormant, blocked and waiting people from queue",()=>{
 const db=fixture();
 const before=JSON.stringify(db.prepare("SELECT * FROM people_flow").all());
 db.exec("PRAGMA query_only=ON");
 const people=peopleSnapshot(db);
 assert.deepEqual(queuedPeople(people).map(p=>p.id),[1]);
 assert.equal(people.find(p=>p.id===6)?.state.stage,"won");
 assert.equal(people.find(p=>p.id===5)?.state.stage,"historical");
 assert.equal(people.find(p=>p.id===3)?.state.stage,"opted_out");
 assert.equal(people.find(p=>p.id===4)?.state.stage,"engaging");
 assert.equal(JSON.stringify(db.prepare("SELECT * FROM people_flow").all()),before);
 assert.throws(()=>db.prepare("DELETE FROM people").run(),/readonly/i);
 const result=localSearch(db,"knowledge fixture");
 assert.equal(result[0].hint,"Journal");
 assert.match(result[0].href,/entry=/);
 assert.deepEqual(localSearch(db,"' OR 1=1 --"),[]);
 db.close();
});
test("Insights distinguishes explicit confirmations, imported history and provider records",()=>{
 const db=fixture();db.exec("PRAGMA query_only=ON");
 const html=renderToStaticMarkup(createElement(Insights,{db}));
 assert.match(html,/Explicit confirmations in ACC/);
 assert.match(html,/Imported exchanges/);
 assert.match(html,/attribution unavailable/);
 assert.match(html,/Not recorded/);
 assert.equal(peopleSnapshot(db)[0].events.length,2);
 db.close();
});
test("Discover is a read-only filtered projection of cached PR36 feeds",()=>{
 const db=fixture();setSetting(db,"people_reset_at","2026-11-29T00:00:00Z");
 const pool:PoolFile={date:"2026-11-30",generated_at:"2026-11-30T08:00:00Z",pool:Array.from({length:44},(_,i)=>({
  user_id:String(i+40),username:"fresh"+i,name:"Cached fixture",followers:7,score:80,reasons:["Useful"],
  bio:"",pillar:i<14?"yourself":i<28?"audience":"business",
  recent_post:{id:String(8000+i),url:"https://x.com/fresh"+i+"/status/"+(8000+i),text:"Complete cached post",created_at:"2026-11-29T08:00:00Z"}
 }))};
 const first=pool.pool[0];pool.pool.push({...first});
 pool.pool.push({...first,username:"fixture1"},{...first,username:"fixture3"});
 db.exec("PRAGMA query_only=ON");
 const rows=discoverSnapshot(db,pool,now);
 assert.equal(rows.length,30);assert.equal(new Set(rows.map(p=>p.handle)).size,30);
 for(const pillar of ["yourself","audience","business"])assert.equal(rows.filter(p=>p.topic===pillar).length,10);
 assert.ok(rows.every(p=>p.likes===null));
 assert.deepEqual(discoverSnapshot(db,{...pool,generated_at:"2026-11-28T08:00:00Z"},now),[]);
 assert.deepEqual(discoverSnapshot(db,{...pool,generated_at:"2026-12-01T08:00:00Z"},now),[]);
 assert.deepEqual(discoverSnapshot(db,pool,new Date("2026-12-06T09:00:00Z")),[]);
 db.close();
});
