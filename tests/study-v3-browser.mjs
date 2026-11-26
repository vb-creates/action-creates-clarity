import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { verifyEditorialCard } from "./editorial-card-browser.mjs";
import { verifyImageCard } from "./text-card-browser.mjs";
import { verifyWriteControls, seedWriteControls } from "./write-controls-browser.mjs";
import path from "node:path";

export async function verifyV3({js,click,until,root,requests,open,controls,mediaOnly,cardOnly,editorial,restart,resize,editDraft}) {
  const dir="data/import/feed";
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(path.join(root,"test.sqlite"));
  try {
    const now=new Date().toISOString();
    const rows = ["thedankoe", "AlexFinn"].map((handle, index) => ({
      id: String(901 + index), handle, link: "https://x.com/" + handle + "/status/" + (901 + index),
      format: "long_post", longpost_rule: 2, text_state: "full", missing: [], created_at: now,
      text: [
        "Opening of fixture " + handle + ".",
        ("Email permission is a choice the reader makes. ").repeat(12),
        "The last line belongs only to " + handle + ".",
      ].join("\n\n"),
      analysis: {
        basis: ["post_text"],
        steps: ["Ask the " + handle + " question", "Test the " + handle + " answer"],
        pacing: handle + " alternates long and short sentences.",
        presentation: handle + " separates the closing line.",
        teaching: handle + " illustrates the decision with a question.",
      },
    }));
    const request_id="9d45f39e-dcbf-40a2-93f7-427f0d133f11";
    db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(request_id);
    writeFileSync(path.join(dir,"outliers.json"),JSON.stringify({schema_version:2,request_id,generated_at:now,
      creator_results:["thedankoe","Tim_Denning","AlexFinn"].map(handle=>({handle,status:"ok"})),rows:cardOnly ? [{id:"904",handle:"Tim_Denning",link:"https://x.com/Tim_Denning/status/904",format:"image_post",text_state:"full",text:"A question about reader choice.",created_at:now,...(editorial ? {images:[{type:"photo",url:"https://fixtures.invalid/reference.png"}],analysis:{basis:["image"],steps:["Inline opening"]},missing:[]} : {missing:["image_asset","image_analysis"]})}] : rows}));
    db.prepare("INSERT INTO content_journal(day,body,source,created_at,updated_at) VALUES(?,?,'you',?,?)").run(now.slice(0,10),"Permission to email is important to me.",now,now);
    if (editorial) {
      const file=path.join(dir,"outliers.json");
      const data=JSON.parse(readFileSync(file,"utf8"));
      data.rows.push({...rows[0],format:"thread",thread_complete:true,
        thread_posts:[{link:rows[0].link,text:rows[0].text},{link:"https://x.com/thedankoe/status/905",text:"Consider an alternative."},
          {link:"https://x.com/thedankoe/status/906",text:"Test your decision."}]});
      writeFileSync(file,JSON.stringify(data));
    }
    const fixtures = controls ? seedWriteControls(db, now) : null;
    await open(); await click("2 Study");
    const select=async(handle)=>until(()=>js(`(()=>{const b=[...document.querySelectorAll("[data-person="+${JSON.stringify(handle)}+"] button")].find(b=>b.textContent==="Use this pattern");if(!b)return false;b.click();return true})()`),"select "+handle);
    async function checkPanel(row) {
      const source = await js(`(() => {
        const aside = [...document.querySelectorAll("aside")].find(a => a.innerText.includes(${JSON.stringify(row.analysis.steps[0])}));
        if (!aside) return null;
        const copy = [...aside.querySelectorAll("*")].find(node => node.textContent === ${JSON.stringify(row.text)} && node.getClientRects().length);
        if (!copy) return null;
        for (let node = copy; node && node !== aside.parentElement; node = node.parentElement) {
          const style = getComputedStyle(node);
          if (Number(style.webkitLineClamp) > 0 || (style.overflowY === "hidden" && node.scrollHeight > node.clientHeight + 1)) return null;
        }
        return aside.innerText;
      })()`);
      assert.ok(source, row.handle + " full creator post is readable in the right-hand panel");
      for (const detail of [...row.analysis.steps, row.analysis.pacing, row.analysis.presentation, row.analysis.teaching])
        assert.ok(source.includes(detail), "Selected analysis includes " + detail);
    }
    const deliver=body=>{
      const sent=requests.find(r=>r.request_id===body.request_id);
      writeFileSync(path.join(dir,"write_sample.json"),JSON.stringify(
        sent?.controls ? {...body,controls_version:1} : body));
    };
    const writes=()=>requests.filter(r=>r.kind==="write_sample");
    const editor='document.querySelector("textarea[name=draft]")?.value';
    if (editorial) return await verifyEditorialCard({db,js,click,until,select,deliver,writes,fixtures,restart,root});
    if (cardOnly) return await verifyImageCard({db,js,click,until,select,deliver,writes,fixtures,restart});
    if (mediaOnly) return await verifyMediaScope({db,js,click,until,select,deliver,writes,rows,dir,editor});
    await select("thedankoe");
    await click("Generate draft");
    await until(()=>writes().length===1,"first mock request");
    const first=writes()[0],sample=controls ? "Permission gives a reader a choice.\n\nMake that choice explicit." : "Permission gives a reader a choice.";
    assert.equal(first.v,3,"Study must select the v3 sender");
    const refs=[{id:"x:901",label:"Original move",url:rows[0].link,use:"structure"}];
    deliver({v:3,status:"ok",generated_at:now,request_id:first.request_id,draft_format:first.format,pattern:"Question",sample,sources:[first.founder[0].id],refs,insight:{insight:"Reader choice",why_it_matters:"Permission",different:"A smaller ask",by:[first.founder[0].id]},moves:[{n:1,job:"Invite the reader",device:"A reader-facing question",creator_line:"Opening of fixture",draft_line:sample}],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}});
    await until(()=>js('document.querySelector("textarea[name=draft]")?.value === '+JSON.stringify(sample)),"editable matching draft");
    await checkPanel(rows[0]);
    await until(()=>js('[...document.querySelectorAll("summary")].some(s=>s.textContent==="How this was written")'),"explanation displayed");
    await until(()=>js('document.querySelector("aside[aria-label*=pattern]")?.innerText.includes("A reader-facing question")'),"Business Buddy structural analysis in panel");
    await js('[...document.querySelectorAll("summary")].find(s=>s.textContent==="How this was written").click()');
    assert.equal(await js('[...document.links].find(a=>a.textContent==="Original move")?.href'),rows[0].link);
    await js('(()=>{const e=document.querySelector("textarea[name=draft]");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(e,"My unsaved revision");e.dispatchEvent(new Event("input",{bubbles:true}))})()');
    await click("New sample");
    await until(()=>writes().length===2,"regenerated request");
    const next=writes()[1];
    assert.equal(next.again,true);
    if (controls) assert.deepEqual(next.controls.previous,{request_id:first.request_id,angle:"Reader choice"});
    assert.notEqual(next.request_id,first.request_id);
    // Expire only this disposable request; the writer will deliver it after Alex's draft.
    assert.equal(db.prepare("UPDATE content_sample_requests SET created_at=? WHERE request_id=?")
      .run("2020-01-01T00:00:00+05:30",next.request_id).changes,1);
    await click("2 Study"); await select("AlexFinn");
    await click("Generate draft");
    await until(()=>writes().length===3,"second mock request");
    deliver({v:3,status:"rejected",request_id:writes()[2].request_id,generated_at:now,error:{code:"spec_unavailable",detail:"Missing spec"}});
    await until(()=>js('document.body.innerText.includes("writer\'s Write spec is missing")'),"matching rejection");
    assert.equal(await js('document.querySelector("textarea[name=draft]").value'),"");
    assert.equal(await js('document.querySelector(".sample-live [aria-live]").textContent.startsWith("Failed:")'),true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_sample_requests").get().n,0);
    assert.equal(writes().length,3);
    await click("Retry");
    await until(()=>writes().length===4,"retry rejected second post");
    const second = writes()[3];
    assert.equal(first.post_id, rows[0].id);
    assert.equal(second.post_id, rows[1].id);
    assert.notEqual(first.request_id, second.request_id);
    const secondText = "Ask readers before adding them to your list."+(controls ? "\n\nLet them decide first." : "");
    deliver({v:3,status:"ok",generated_at:new Date().toISOString(),request_id:second.request_id,
      draft_format:second.format,pattern:"Demonstration",sample:secondText,sources:[second.founder[0].id],
      refs:[{id:"x:"+second.post_id,label:"Second original",url:rows[1].link,use:"structure"}],
      moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}});
    await until(()=>js(editor+" === "+JSON.stringify(secondText)),"second creator's own draft");
    const secondId = await js('new URLSearchParams(location.search).get("outline")');
    await checkPanel(rows[1]);
    const variation="A different angle."+(controls ? "\n\nStart with the choice." : "");
    deliver({v:3,status:"ok",generated_at:now,request_id:next.request_id,draft_format:next.format,pattern:"Question",sample:variation,sources:[next.founder[0].id],refs,moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}});
    await click("2 Study"); await select(rows[0].handle);
    await until(()=>js(editor+' === "My unsaved revision"'),"first creator's unsaved edit recovered");
    const firstId = await js('new URLSearchParams(location.search).get("outline")');
    assert.notEqual(firstId,secondId);
    await until(()=>js('document.querySelector(".x-compose details")?.textContent.includes("A different angle.")'),"first creator's cached sample");
    await checkPanel(rows[0]);
    if (controls) {
      await js('[...document.querySelectorAll(".x-compose details")].find(d=>d.textContent.includes("Replace editor text")).open=true');
      await click("Replace editor text");
      await until(()=>js(editor+" === "+JSON.stringify(variation)),"explicitly applied the alternative to the editor");
    }
    await click("2 Study"); await select(rows[1].handle);
    await until(()=>js(editor+" === "+JSON.stringify(secondText)),"second creator's cached draft recovered");
    assert.equal(await js('new URLSearchParams(location.search).get("outline")'),secondId);
    await checkPanel(rows[1]);
    assert.equal(writes().length,4,"reopening either creator uses its own cache");
    const saved=db.prepare("SELECT request_id,sample FROM content_samples WHERE cache_key=?");
    assert.deepEqual({...saved.get("study-outline:"+firstId)},{request_id:next.request_id,sample:variation});
    assert.deepEqual({...saved.get("study-outline:"+secondId)},{request_id:second.request_id,sample:secondText});
    if (controls) {
      for (const width of [390,1440]) {
        await resize(width); await checkPanel(rows[1]);
        const overflow=await js('document.documentElement.scrollWidth<=innerWidth+1 ? [] : [...document.querySelectorAll("body *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,15).map(e=>[e.tagName,e.className,Math.round(e.getBoundingClientRect().right)])');
        assert.deepEqual(overflow,[],"responsive Write page fits "+width+" "+JSON.stringify(overflow));
      }
      await verifyWriteControls({db, js, click, until, select, deliver, writes, rows, fixtures, restart, editDraft});
    }
    console.log("PASS: two verified long creator posts, distinct request IDs and outlines, matching editable drafts, complete right-hand post and structural breakdown, retry after rejection, unsaved edit and cached revisits in Chrome.");
    if (controls) await verifyMediaScope({db,js,click,until,select,deliver,writes,rows,dir,editor});

  } finally {db.close();}
}

async function verifyMediaScope({db,js,click,until,select,deliver,writes,rows,dir,editor}) {
  // Verified accompanying text with missing media is usable only as text.
  const id="461152be-248d-49a7-8890-c054df538d96", stamp=new Date().toISOString();
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(id);
  const clip={...rows[0],id:"903",link:"https://x.com/thedankoe/status/903",format:"video",
    text:"A verified caption about reader choice.",missing:["video_asset","transcript","timed_video_analysis"]};
  delete clip.analysis;
  writeFileSync(path.join(dir,"outliers.json"),JSON.stringify({schema_version:2,request_id:id,generated_at:stamp,
    creator_results:["thedankoe","Tim_Denning","AlexFinn"].map(handle=>({handle,status:"ok"})),rows:[clip]}));
  await click("2 Study");
  await until(()=>js('location.search.includes("tab=study") && !!document.querySelector("select[name=format] option[value=video_script]")'),"Study format filter");
  await js('(()=>{const s=document.querySelector("select[name=format]");s.value="video_script";s.dispatchEvent(new Event("change",{bubbles:true}));s.form.requestSubmit(s.form.querySelector("button"));})()');
  await until(()=>js('location.search.includes("format=video_script") && document.querySelectorAll(".study-card").length===1'),"only the video example remains");
  await select("thedankoe");
  await until(()=>js('document.querySelector("select[name=format]")?.value==="video_script" && document.querySelector("aside[aria-label*=pattern]")?.innerText.includes("timed video analysis")'),"video source type and missing evidence");
  assert(await js('document.querySelector("aside[aria-label*=pattern]").innerText.includes("text-only")'));
  const count=writes().length;
  await click("Generate draft");await until(()=>writes().length===count+1,"text-only video request");
  assert.equal(writes().at(-1).controls.basis,"written_only");
  const pendingVideo=writes().at(-1);
  await click("Release pending request");
  await until(()=>js('document.body.innerText.includes("Cancelled locally")'),"released only the selected job");
  const script="## Hook\nAsk the reader.\n\n## Spoken script\nInvite one specific reply.\n\n## Shot list\nShow the question.\n\n## Suggested visuals\nHighlight the reply field.\n\n## Accompanying post\nStart by listening.";
  deliver({v:3,status:"ok",request_id:pendingVideo.request_id,generated_at:stamp,draft_format:"video_script",sample:script,
    pattern:"A specific question",sources:[pendingVideo.founder[0].id],refs:[],moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}});
  await click("Retry");await until(()=>js(editor+" === "+JSON.stringify(script)),"Retry recovers the exact completed delivery");
  assert.equal(writes().length,count+1,"recovery spent no generation");
  console.log("PASS: cancelled request recovered through Retry with zero repeated writer calls.");
  console.log("PASS: Study format filtering, source-format default and explicitly limited video-caption analysis.");
}
