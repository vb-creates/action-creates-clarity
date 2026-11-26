import assert from "node:assert/strict";

export function seedWriteControls(db, now) {
  const idea="Older lighthouse idea: use a welcome email to ask readers why they subscribed. A complete fixture idea with a distinct ending.";
  const otherIdea="Teach distribution by showing two concrete choices.";
  const insert=db.prepare("INSERT INTO content_ideas(text,source,created_at) VALUES(?,'you',?)");
  const ideaId=Number(insert.run(idea,"2025-01-10").lastInsertRowid);
  const otherId=Number(insert.run(otherIdea,"2025-01-11").lastInsertRowid);
  for(let i=0;i<350;i++) insert.run("Later fixture idea "+i,now);
  const entry=db.prepare("INSERT INTO content_journal(day,body,source,created_at,updated_at) VALUES(?,?,'you',?,?)");
  const oldDay="2025-03-10", oldText="An older journal note about trust in a welcome email and what I learned from reader replies.";
  const journalId=Number(entry.run(oldDay,oldText,oldDay,oldDay).lastInsertRowid);
  const pageId="92c10245-2134-4571-ae72-314bec810768", excludedPage="92c10245-2134-4571-ae72-314bec810769";
  db.prepare("INSERT INTO settings(key,value) VALUES('notion_allowlist',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(pageId);
  const insertPage=db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,'','note',?,?)");
  insertPage.run(pageId,"Approved welcome email strategy","Trust begins with giving readers control.",now);
  insertPage.run(excludedPage,"Not approved","Never share this fixture",now);
  return {idea,otherIdea,ideaId,otherId,journalId,oldDay,oldText,pageId,excludedPage};
}

export async function verifyWriteControls({db,js,click,until,select,deliver,writes,rows,fixtures:f,restart,editDraft}) {
  const total=writes().length;
  const named=name=>'document.getElementsByName('+JSON.stringify(name)+')[0]';
  const editor='document.querySelector("textarea[name=draft]")';
  const outline=()=>js('Number(new URLSearchParams(location.search).get("outline"))');
  const value=name=>js(named(name)+'.value');
  const change=async(name,value)=>{
    await until(()=>js('!!'+named(name)),name+" available");
    const ok=await js(`(()=>{
      const el=${named(name)},value=${JSON.stringify(String(value))};
      if(el.tagName==="SELECT" && !Array.from(el.options).some(o=>o.value===value))return false;
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
      el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));return true;
    })()`);
    assert.ok(ok,"Can choose "+name+" using supplied stable ID");
    await until(()=>js(named(name)+'.value === '+JSON.stringify(String(value))),name+" selected");
  };
  const selectOption=async(name,id)=>{
    const options=await js('[...'+named(name)+'.options].map(o=>o.value)');
    const option=options.find(s=>s===String(id)||s.endsWith(":"+id));
    assert.notEqual(option,undefined,"Pinned source appears in "+name);
    await change(name,option);
  };
  const run=async(double=false)=>{
    const before=writes().length;
    if(double){
      await js(`(()=>{const b=[...document.querySelectorAll("button")].find(b=>!b.disabled && b.textContent.trim()==="Generate draft"); b.click();b.click();})()`);
    }else await click("Generate draft");
    await until(()=>writes().length>before,"explicit mock generation");
    assert.equal(writes().length,before+1);
    return writes()[before];
  };
  const success=(request,sample,sources,finished={})=>deliver({...finished,v:3,status:"ok",controls_version:1,request_id:request.request_id,generated_at:new Date().toISOString(),
    draft_format:request.format,pattern:"A question then a choice",sample,sources,refs:[{id:"x:"+request.post_id,label:"Creator post",use:"structure",url:rows[0].link},
      ...sources.filter(id=>id.startsWith("notion:")).map(id=>({id,label:"Approved welcome email strategy",use:"background",url:"https://app.notion.com/p/"+id.slice(7).replaceAll("-","")}))],
    moves:[],claims:[],dropped:[],context:{theme:"",topic:"Welcome email",theme_source:"none",notion_failed:[]}});
  const shown=text=>until(()=>js(editor+"?.value === "+JSON.stringify(text)), "editor displays mock response");
  await click("2 Study"); await select(rows[0].handle);
  const defaultOutline=await until(async()=>await js('location.search.includes("outline=") && !!document.querySelector("textarea[name=draft]")') && await outline(),"default Dan outline");
  const options=await js(named("ideaId")+".options.length");
  assert.ok(options>=352,"full idea bank is selectable");
  await change("ideaSearch","Older lighthouse");
  await selectOption("ideaId",f.ideaId);
  await until(()=>js('document.querySelector("[aria-label=\\"Selected idea\\"]")?.innerText.includes('+JSON.stringify(f.idea)+")"),"whole selected idea");
  await change("source","notion");
  await selectOption("notionId",f.pageId);
  const instructions="Use the trust note.\nKeep the question “why subscribe?” and avoid follower counts.";
  await change("instructions",instructions);
  const notion=await run(true);
  assert.equal(notion.controls.version,1);
  assert.equal(notion.controls.source,"notion");
  assert.equal(notion.controls.instructions,instructions);
  assert.equal(notion.controls.idea,"idea:"+f.ideaId);
  assert.equal(notion.controls.notion,"notion:"+f.pageId);
  assert.equal(notion.founder[0].id,"idea:"+f.ideaId);
  assert.deepEqual(notion.notion.map(n=>n.id),["notion:"+f.pageId]);
  assert.ok(!JSON.stringify(notion).includes(f.excludedPage));
  const notionText="A welcome email can ask why a reader subscribed.\n\nGive them an easy way to reply.";
  success(notion,notionText,[notion.controls.idea,notion.controls.notion]);
  await shown(notionText);
  const notionOutline=await outline();
  assert.notEqual(notionOutline,defaultOutline);
  assert.equal(writes().length,total+1,"double click sends one request");
  // A different idea, source and instructions must produce a separate draft for this same post.
  await change("ideaSearch","");
  await selectOption("ideaId",f.otherId);
  await change("source","journal"); await selectOption("journalId",f.journalId);
  const journalInstructions="Use the older Journal note. Show the choice, then explain the result.";
  await change("instructions",journalInstructions);
  const journal=await run();
  assert.equal(journal.controls.source,"journal");
  assert.equal(journal.controls.idea,"idea:"+f.otherId);
  assert.equal(journal.controls.journal,"journal:"+f.journalId);
  assert.equal(journal.controls.instructions,journalInstructions);
  assert.ok(journal.founder.some(n=>n.id===journal.controls.journal && f.oldText.includes(n.t)));
  await until(async()=>await outline()!==notionOutline,"distinct Journal outline");
  const journalOutline=await outline();
  const pending=db.prepare("SELECT request_id FROM content_sample_requests").get();
  assert.equal(pending?.request_id,journal.request_id);
  await restart();
  assert.equal(await outline(),journalOutline);
  assert.equal(await value("instructions"),journalInstructions);
  assert.equal(await value("source"),"journal");
  assert.ok((await value("ideaId")).endsWith(String(f.otherId)));
  assert.ok((await value("journalId")).endsWith(String(f.journalId)));
  assert.equal(db.prepare("SELECT request_id FROM content_sample_requests").get()?.request_id,journal.request_id);
  const journalText="My reader replies changed what I put in a welcome email.\n\nAsk one practical question.";
  success(journal,journalText,[journal.controls.idea,journal.controls.journal]);
  await click("Load sample"); await shown(journalText);
  await until(()=>js('document.body.innerText.includes('+JSON.stringify("Journal #"+f.journalId)+')'),"older Journal attribution");
  assert.equal(writes().length,total+2,"loading the delivered sample sends no generation");
  const samples=db.prepare("SELECT sample FROM content_samples WHERE cache_key=?");
  assert.equal(samples.get("study-outline:"+notionOutline).sample,notionText);
  assert.equal(samples.get("study-outline:"+journalOutline).sample,journalText);
  assert.ok(db.prepare("SELECT count(*) AS n FROM content_sample_history").get().n>0,"previous drafts preserved on restart");
  // Reuse one verified creator's moves in all six output formats. Check the
  // serialized request, displayed deliverable, saved editor and prior versions.
  const outputs={
    short_post:"Ask a reader what they need before choosing the topic.",
    long_post:"A welcome email opens a conversation.\n\nOne direct question gives readers a reason to reply.",
    article:"## Title options\nAn open question\nThe welcome note\n\n## Central argument\nStart a conversation.\n\n## Article body\nA welcome email is an invitation.\n\n### Ask one question\nInvite a specific reply.\n\nClose by listening.\n\n## Cover concept\nAn envelope beside a question.",
    thread:"1. Choose one question.\n\n2. Invite a reply.\n\n3. Read the responses before writing again.",
    image_post:"",
    video_script:"## Hook\nWhat belongs in a welcome email?\n\n## Spoken script\nOpen with one question. Give the reader time to answer.\n\n## Shot list\nShow the email. Cut to the reply field.\n\n## Suggested visuals\nHighlight the question.\n\n## Accompanying post\nOne question starts a conversation.",
  };
  const subjects="Ask the reader what they need. This is my own idea.";
  const produced=new Set();
  for(const [format,copy] of Object.entries(outputs)){
    await change("format",format); await change("source","own");
    await change("subject",subjects); await change("instructions","Use the reader's question.");
    const req=await run();
    assert.equal(req.format,format);assert.equal(req.controls.subject.text,subjects);
    assert.equal(req.controls.source_format,format==="long_post"?undefined:"long_post");
    assert.deepEqual(req.founder,[]);
    await until(async()=>req.controls.subject.id==="subject:"+await outline(),"destination draft opened for "+format);
    if (format==="image_post") {
      assert.equal(req.controls.output,"text_card");
      const caption="Ask one specific question.";
      success(req,undefined,[req.controls.subject.id],{output_format:format,image_kind:"text_card",caption,card_headline:"Start with a question",card_body:"Give readers room to answer."});
      await until(()=>js(named("caption")+"?.value==="+JSON.stringify(caption)),"finished caption");
      const id=await outline();assert(!produced.has(id));produced.add(id);
      await change("caption",caption+" Saved edit.");await click("Save draft");
      await until(()=>JSON.parse(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id).body).caption===caption+" Saved edit.","saved edited image post");
      continue;
    }
    success(req,copy,[req.controls.subject.id]);
    await shown(copy);
    const id=await outline();assert(!produced.has(id));produced.add(id);
    await editDraft(copy+"\n\nSaved edit.");
    await shown(copy+"\n\nSaved edit."); await click("Save draft");
    await until(()=>db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id)?.body===copy+"\n\nSaved edit.","saved edited "+format);
    await until(()=>js('document.querySelector("textarea[name=draft]")?.value.endsWith("Saved edit.")'),"saved editor");
    console.log("PASS: generated, edited and saved "+format);
  }
  await restart();
  assert.equal(await value("format"),"video_script");assert.equal(await value("subject"),subjects);
  await shown(outputs.video_script+"\n\nSaved edit.");
  console.log("PASS: all six formats generated, rendered, edited and saved separately in Chrome; own subject and saved video survived restart.");
  console.log("PASS: explicit controls in Chrome, 352 ideas including oldest, distinct chosen idea and pinned knowledge, intact instructions, duplicate-click protection, ACC restart and matching saved delivery recovery without a new request.");
}
