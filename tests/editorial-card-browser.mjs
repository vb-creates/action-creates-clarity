import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

// Optional private copy/reference paths are passed to this offline harness
// only. The loopback test server receives a synthetic idea and no credentials.
export async function verifyEditorialCard({db,js,click,until,select,deliver,writes,fixtures,restart,root}) {
  const fixture=process.env.ACC_PRIVATE_CARD_FIXTURE ? JSON.parse(readFileSync(process.env.ACC_PRIVATE_CARD_FIXTURE,"utf8")) :
    {caption:"A question worth asking.",card_headline:"Start with the question.",card_body:"Describe one decision the reader can make today."};
  await select("Tim_Denning");
  await until(()=>js('!!document.querySelector("[name=ideaId]")'),"Write settings mounted");
  await js(`(()=>{const el=document.querySelector("[name=ideaId]");el.value="${fixtures.ideaId}";el.dispatchEvent(new Event("change",{bubbles:true}));})()`);
  await click("Generate draft");await until(()=>writes().length===1,"one local write");
  const req=writes()[0],marker=req.controls.editorial;
  assert.equal(marker.scope,"inspected_media");assert.equal(req.format,"image_post");
  const design={v:1,layout:"inline_editorial",ratio:"4:5",font:"sans",body_px:40,lead_weight:700,body_weight:400,lead_scale:1,
    align:"justify",bg:"#000000",fg:"#FFFFFF",padding_pct:9.5,line_height:1.32,para_em:0,basis:"image"};
  deliver({request_id:req.request_id,generated_at:new Date().toISOString(),v:3,status:"ok",controls_version:1,draft_format:req.format,
    output_format:req.format,image_kind:"text_card",...fixture,design,sources:[req.controls.idea],refs:[],claims:[],
    insight:{insight:"Choose a reader.",why_it_matters:"A focused question.",different:"One decision.",by:[req.controls.idea],steps:["Ask","Listen"],payoff:"An answer."},
    editorial:{...marker,pattern:{opening:"Direct address",sentence_form:"Prose",sequence:["Ask","Develop"],essential:["Inline lead"],flexible:[],closing:"Practical implication"},
      review:Object.fromEntries(["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions"].map(k=>[k,"pass"]))}});
  const canvas='document.querySelector("canvas[aria-label]")';
  await until(()=>js(canvas+"?.clientWidth>0"),"adaptive preview");
  await js('[...document.querySelectorAll("summary")].find(e=>e.textContent==="Review sample").closest("details").open=true');
  await click("Reject");
  const decision=()=>db.prepare("SELECT action,reason FROM writing_events WHERE request_id=? AND action IN ('approved','rejected') ORDER BY id DESC LIMIT 1").get(req.request_id);
  await until(()=>decision()?.action==="rejected","one-click rejection");
  assert.equal(decision().reason,"");
  await click("Approve"); await until(()=>decision()?.action==="approved","one-click approval");
  const initial=await js(canvas+'.toDataURL("image/png")');
  await js(`window.exportBytes=new Promise(resolve=>{const old=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=async function(){
    HTMLAnchorElement.prototype.click=old;const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(await(await fetch(this.href)).blob());};});void 0`);
  await click("Download PNG · 2160 × 2700");
  assert.equal(await js("window.exportBytes"),initial,"download equals preview pixels");
  if (process.env.ACC_PRIVATE_CARD_PNG) {
    const left=await sharp(process.env.ACC_PRIVATE_CARD_PNG).resize(540,675,{fit:"contain",background:"black"}).png().toBuffer();
    const right=await sharp(Buffer.from(initial.split(",")[1],"base64")).resize(540,675).png().toBuffer();
    const comparison=path.join(root,"approved-left-rendered-right.png");
    await sharp({create:{width:1092,height:675,channels:3,background:"#666"}}).composite([{input:left,left:0,top:0},{input:right,left:552,top:0}]).png().toFile(comparison);
    async function measure(img) {
      const {data,info}=await sharp(img).greyscale().raw().toBuffer({resolveWithObject:true});
      const rows=[];let xMin=info.width,xMax=0,lines=0,previous=-2;
      for(let y=0;y<info.height;y++){
        let count=0;
        for(let x=0;x<info.width;x++)if(data[y*info.width+x]>160){count++;xMin=Math.min(xMin,x);xMax=Math.max(xMax,x);}
        if(count>3){rows.push(y);if(y>previous+1)lines++;previous=y;}
      }
      return {left:xMin,right:xMax,top:rows[0],bottom:rows.at(-1),lines};
    }
    const ref=await measure(left),actual=await measure(right);
    console.log("Approved PNG and rendered PNG @540x675:",ref,actual,comparison);
    assert(Math.abs(ref.left-actual.left)<8 && Math.abs(ref.right-actual.right)<8);
    assert(Math.abs(ref.lines-actual.lines)<=2 && Math.abs(ref.top-actual.top)<40 && Math.abs(ref.bottom-actual.bottom)<40);
  }
  const summary='[...document.querySelectorAll("summary")].find(e=>e.textContent.includes("Card design"))';
  await js(summary+".click()");
  const ratio='[...document.querySelectorAll("label")].find(e=>e.textContent.startsWith("Aspect ratio")).querySelector("select")';
  await js(`(()=>{const el=${ratio};el.value="16:9";el.dispatchEvent(new Event("change",{bubbles:true}));})()`);
  if(process.env.ACC_PRIVATE_CARD_FIXTURE) {
    await until(()=>js('document.body.innerText.includes("exceeds the available height")'),"specific overflow");
    assert(await js('[...document.querySelectorAll("button")].find(b=>b.textContent.startsWith("Download PNG")).disabled'));
  }
  const id=await js('Number(new URLSearchParams(location.search).get("outline"))');
  await click("Save draft");await until(()=>JSON.parse(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id).body).manualDesign?.ratio==="16:9","persisted manual design in SQLite");
  assert.equal(db.prepare("SELECT request_id FROM writing_events WHERE action='saved' ORDER BY id DESC LIMIT 1").get()?.request_id,req.request_id);
  await restart();await until(()=>js('document.querySelector("input[name=draft]")?.value.includes("manualDesign")'),"saved manual design after restart");
  await until(()=>js(canvas+"?.width===2160"),"painted saved design after hydration");
  await js(summary+".click()");await click("Reset to generated design");
  await until(()=>js(canvas+"?.height===2700 && "+canvas+".width===2160 && "+canvas+".clientWidth>0"),"restored design");
  assert.ok(await js(canvas+'.toDataURL("image/png")')===initial,"reset restores the initial raster");
  assert.equal(writes().length,1);
  await click("2 Study");await select("thedankoe");
  const named=n=>'document.querySelector("[name='+n+']")';
  await until(()=>js(named("scope")+'?.value==="sequence"'),"substantive thread suggested");
  const original=await js("location.search");
  await js(named("scope")+'.closest("details").open=true');
  await js('document.querySelector(\'fieldset input[value="905"]\').click()');
  await click("Save settings");
  await until(()=>js("location.search!=="+JSON.stringify(original)+" && "+named("members")+'?.value==="901,906"'),"separate selected-subset draft");
  const subset=await js("location.search");
  await js(`(()=>{const el=${named("scope")};el.value="root";el.dispatchEvent(new Event("change",{bubbles:true}));})()`);
  await js(`(()=>{const el=${named("format")};el.value="article";el.dispatchEvent(new Event("change",{bubbles:true}));})()`);
  await click("Save settings");
  await until(()=>js("location.search!=="+JSON.stringify(subset)+" && "+named("scope")+'?.value==="root" && '+named("format")+'?.value==="article"'),"root with manual cross-format override");
  assert.equal(writes().length,1);
  console.log("PASS: substantive thread suggestion, explicit subset, separate draft identity and manual root-to-article override without another request.");
  console.log("PASS: local writer, editor, PNG byte parity, manual override, overflow, restart, reset; one mocked request.");
}
