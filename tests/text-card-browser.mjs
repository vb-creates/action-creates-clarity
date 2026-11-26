import assert from "node:assert/strict";

export async function verifyImageCard({db,js,click,until,select,deliver,writes,fixtures,restart}) {
  await select("Tim_Denning");
  const field=name=>'document.querySelector("[name='+name+']")';
  async function change(name,value) {
    await until(()=>js('!!'+field(name)),name+" mounted");
    await js(`(()=>{const el=${field(name)};Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,${JSON.stringify(String(value))});
      el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true}));})()`);
  }
  const shown=(name,value)=>until(()=>js(field(name)+"?.value==="+JSON.stringify(value)),name+" shown");
  await shown("format","image_post");
  await change("ideaId",fixtures.ideaId);
  await change("source","idea");
  await change("instructions","Use the reader's own question.");
  assert.equal(writes().length,0);
  await click("Generate draft"); await until(()=>writes().length===1,"one Generate click");
  const first=writes()[0];
  assert.equal(first.controls.output,"text_card");
  assert.equal(first.controls.source_format,undefined);
  assert.equal(first.controls.instructions,"Use the reader's own question.");
  assert.equal(first.controls.idea,"idea:"+fixtures.ideaId);
  assert.equal(first.controls.source,"idea");
  const original={caption:"Give readers space to reply.",card_headline:"Ask one question",card_body:"The next issue can begin with a reader's answer.",card_footer:"Saturday notes"};
  const result=(req,copy)=>deliver({v:3,status:"ok",request_id:req.request_id,generated_at:new Date().toISOString(),draft_format:"image_post",
    output_format:"image_post",image_kind:"text_card",...copy,sources:[req.controls.idea],refs:[],claims:[],
    ...(req.again ? {moves:[{n:1,job:"Lead with the choice",device:"Direct address",creator_line:"A question about reader choice.",draft_line:copy.card_headline}]}:{}),
    source_summary:"Fixture explanation about the selected idea."});
  result(first,original);await shown("caption",original.caption);
  assert.equal(await js(field("card_headline")+".value"),original.card_headline);
  const editor=await js('document.querySelector(".x-compose").innerText');
  assert.doesNotMatch(editor,/visual concept|image prompt|fixture explanation/i);
  const preview=await js('(()=>{const e=document.querySelector(".text-card-preview");const r=e.getBoundingClientRect();return [r.width/r.height,getComputedStyle(e).backgroundColor,e.innerText];})()');
  assert(Math.abs(preview[0]-.8)<.01);assert.equal(preview[1],"rgb(18, 18, 18)");assert(preview[2].includes(original.card_body));
  const explanation='[...document.querySelectorAll("details")].find(d=>d.querySelector("summary")?.textContent==="How this was written")';
  await until(()=>js('!!'+explanation),"explanation available");assert.equal(await js(explanation+".open"),false);
  await js(explanation+'.querySelector("summary").click()');
  assert(await js(explanation+'.innerText.includes("Fixture explanation")'));
  const edited={caption:"Edited caption",card_headline:"Edited headline",card_body:"Edited body\nSecond line.",card_footer:"Edited footer"};
  for (const [name,val] of Object.entries(edited)) {await change(name,val);await shown(name,val);}
  assert(await js('document.querySelector(".text-card-preview").innerText.includes("Edited body")'));
  await click("Save draft");
  const id=Number(await js('new URLSearchParams(location.search).get("outline")'));
  const saved=()=>JSON.parse(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id).body);
  await until(()=>saved().card_headline===edited.card_headline,"durable edit");
  await restart();
  for (const [name,val] of Object.entries(edited)) await shown(name,val);
  await js(`window.cardDownload=new Promise(resolve=>{
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=async function(){
      HTMLAnchorElement.prototype.click=click;
      const blob=await (await fetch(this.href)).blob(), bitmap=await createImageBitmap(blob);
      const c=document.createElement("canvas");c.width=216;c.height=270;
      const ctx=c.getContext("2d");ctx.drawImage(bitmap,0,0,216,270);
      const pixels=ctx.getImageData(0,0,216,270).data;
      resolve([this.download,blob.type,bitmap.width,bitmap.height,pixels[0],pixels.some((v,i)=>i%4===0 && v>200)]);
    };
  });void 0`);
  await click("Download PNG · 2160 × 2700");
  assert.deepEqual(await js("window.cardDownload"),["acc-text-card.png","image/png",2160,2700,18,true]);
  await js('window.open=(url)=>{window.intentUrl=url;return null}');
  await click("Post on X");
  const intent=new URL(await js("window.intentUrl"));
  assert.equal(intent.origin+intent.pathname,"https://x.com/intent/post");
  assert.deepEqual([...intent.searchParams],[["text",edited.caption]]);
  console.log("PASS: decoded local 2160 × 2700 PNG with dark background and light lettering; X composer received only the edited caption.");
  await click("New sample"); await until(()=>writes().length===2,"fresh variation");
  const second=writes()[1];assert.notEqual(first.request_id,second.request_id);
  assert.equal(second.controls.previous.angle,original.card_headline);
  await click("Release pending request");await until(()=>js('document.body.innerText.includes("Cancelled locally")'),"released");
  const variation={...original,caption:"Read the reply before writing.",card_headline:"Start with the answer"};
  result(second,variation);await click("Retry");
  await until(()=>js('document.querySelector(".x-compose details")?.textContent.includes("Start with the answer")'),"recovered card suggestion");
  const movesPanel='document.querySelector("aside[aria-label*=pattern] details")';
  await until(()=>js("!!"+movesPanel),"writer analysis in pattern panel");
  assert.equal(await js(movesPanel+".open"),false);
  await js(movesPanel+'.querySelector("summary").click()');assert(await js(movesPanel+'.innerText.includes("Direct address")'));
  assert.equal(writes().length,2);
  await shown("card_headline",edited.card_headline);
  assert.equal(saved().card_body,edited.card_body);
  const history=db.prepare("SELECT sample FROM content_sample_history WHERE request_id=?").get(first.request_id);
  assert.equal(JSON.parse(history.sample).card_headline,original.card_headline);
  await js('[...document.querySelectorAll(".x-compose details")].find(d=>d.textContent.includes("Replace editor text")).open=true');
  await click("Replace editor text");await shown("card_headline",variation.card_headline);
  console.log("PASS: one-click final text card, caption, dark 4:5 preview, secondary explanation, live edits to all four fields, saved restart, new sample, archived original, no-charge Retry recovery and explicit replacement in Chrome.");
}
