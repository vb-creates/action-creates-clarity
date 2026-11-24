import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

export async function verifyV3({js,click,until,root,requests,open}) {
  const dir="data/import/feed";
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(path.join(root,"test.sqlite"));
  try {
    const now=new Date().toISOString();
    const rows=["thedankoe","AlexFinn"].map((handle,i)=>({id:String(901+i),handle,link:"https://x.com/"+handle+"/status/"+(901+i),format:"short_post",text_state:"full",text:"Permissions matter when starting an email newsletter.",missing:[],created_at:now}));
    const request_id="9d45f39e-dcbf-40a2-93f7-427f0d133f11";
    db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(request_id);
    writeFileSync(path.join(dir,"outliers.json"),JSON.stringify({schema_version:2,request_id,generated_at:now,
      creator_results:["thedankoe","Tim_Denning","AlexFinn"].map(handle=>({handle,status:"ok"})),rows}));
    db.prepare("INSERT INTO content_journal(day,body,source,created_at,updated_at) VALUES(?,?,'you',?,?)").run(now.slice(0,10),"Permission to email is important to me.",now,now);
    await open(); await click("2 Study");
    const select=async(handle)=>until(()=>js(`(()=>{const b=[...document.querySelectorAll("[data-person="+${JSON.stringify(handle)}+"] button")].find(b=>b.textContent==="Use this pattern");if(!b)return false;b.click();return true})()`),"select "+handle);
    const deliver=body=>writeFileSync(path.join(dir,"write_sample.json"),JSON.stringify(body));
    const writes=()=>requests.filter(r=>r.kind==="write_sample");
    await select("thedankoe");
    await until(()=>writes().length===1,"first mock request");
    const first=writes()[0],sample="Permission gives a reader a choice.";
    assert.equal(first.v,3,"Study must select the v3 sender");
    const refs=[{id:"x:901",label:"Original move",url:rows[0].link,use:"structure"}];
    deliver({v:3,status:"ok",generated_at:now,request_id:first.request_id,draft_format:first.format,pattern:"Question",sample,sources:[first.founder[0].id],refs,insight:{insight:"Reader choice",why_it_matters:"Permission",different:"A smaller ask",by:[first.founder[0].id]},moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}});
    await until(()=>js('document.querySelector("textarea[name=draft]")?.value === '+JSON.stringify(sample)),"editable matching draft");
    await until(()=>js('[...document.querySelectorAll("summary")].some(s=>s.textContent==="How this was written")'),"explanation displayed");
    await js('[...document.querySelectorAll("summary")].find(s=>s.textContent==="How this was written").click()');
    assert.equal(await js('[...document.links].find(a=>a.textContent==="Original move")?.href'),rows[0].link);
    await js('(()=>{const e=document.querySelector("textarea[name=draft]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,"My unsaved revision");e.dispatchEvent(new Event("input",{bubbles:true}))})()');
    await click("New sample");
    await until(()=>writes().length===2,"regenerated request");
    const next=writes()[1];
    assert.equal(next.again,true);
    assert.notEqual(next.request_id,first.request_id);
    deliver({v:3,status:"ok",generated_at:now,request_id:next.request_id,draft_format:next.format,pattern:"Question",sample:"A different angle.",sources:[next.founder[0].id],refs,moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}});
    await until(()=>js('document.querySelector(".x-compose details")?.textContent.includes("A different angle.")'),"new suggestion");
    assert.equal(await js('document.querySelector("textarea[name=draft]").value'),"My unsaved revision");
    await click("2 Study"); await select("AlexFinn");
    await until(()=>writes().length===3,"second mock request");
    deliver({v:3,status:"rejected",request_id:writes()[2].request_id,generated_at:now,error:{code:"spec_unavailable",detail:"Missing spec"}});
    await until(()=>js('document.body.innerText.includes("writer\'s Write spec is missing")'),"matching rejection");
    assert.equal(await js('document.querySelector("textarea[name=draft]").value'),"");
    assert.equal(await js('document.querySelector(".sample-live [aria-live]").textContent.startsWith("Failed:")'),true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_sample_requests").get().n,0);
    assert.equal(writes().length,3);
    console.log("PASS: development Chrome, mock v3 success, editable draft, cited reference, rejection and stopped polling.");
  } finally {db.close();}
}
