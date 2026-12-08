"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { designBounds, designOptions, type CardDesign } from "@/lib/card-design";
import type { TextCard } from "@/lib/text-card";
import { downloadCanvas } from "./export-text-card";

type Word={text:string;font:string;width:number;space:number;size:number};
function paint(canvas:HTMLCanvasElement,card:TextCard,d:CardDesign) {
  const ctx=canvas.getContext("2d");
  if (!ctx) return "Your browser could not create the card preview.";
  const [w,h]=d.ratio.split(":").map(Number);
  const width=1080,height=Math.round(width*h/w),padding=width*d.padding_pct/100,available=width-2*padding;
  canvas.width=width*2;canvas.height=height*2;ctx.scale(2,2);
  ctx.fillStyle=d.bg;ctx.fillRect(0,0,width,height);
  const family=d.font==="sans" ? "Arial, sans-serif" : "Georgia, serif";
  const lines:{words:Word[];width:number;height:number;gap:number;last:boolean}[]=[];
  let words:Word[]=[],used=0,gap=0;
  const finish=(last:boolean)=>{
    if (!words.length) return;
    lines.push({words,width:used,height:Math.max(...words.map(w=>w.size))*d.line_height,gap,last});
    words=[];used=0;gap=0;
  };
  function add(text:string,lead=false) {
    const size=d.body_px*(lead?d.lead_scale:1);
    const font=(lead?d.lead_weight:d.body_weight)+" "+size+"px "+family;
    ctx!.font=font;
    for (const [i,paragraph] of text.split(/\r?\n/).entries()) {
      if (i) {finish(true);gap+=d.para_em*d.body_px;}
      for (const t of paragraph.trim().split(/\s+/).filter(Boolean)) {
        const word={text:t,font,width:ctx!.measureText(t).width,space:ctx!.measureText(" ").width,size};
        if (words.length && used+word.space+word.width>available) finish(false);
        used+=word.width+(words.length?word.space:0);words.push(word);
      }
    }
  }
  add(card.card_headline,true);
  if (d.layout==="stacked") {finish(true);gap=d.body_px*d.para_em;}
  add(card.card_body);
  if (card.card_footer) {finish(true);gap=d.body_px*d.para_em;add(card.card_footer);}
  finish(true);
  const block=lines.reduce((n,l)=>n+l.height+l.gap,0);
  if (lines.some(l=>l.width>available)) return "A word exceeds the card width. Reduce the type size or padding, or edit that word.";
  if (block>height-padding*2) return "The copy exceeds the available height by "+Math.ceil(block-(height-padding*2))+" design pixels. Reduce the type size or spacing, or choose a taller card.";
  // Inline editorial pages align to the top inset on each axis. Stacked
  // cards retain their centered composition. Keep all lines inside the inset.
  let top=d.layout==="inline_editorial" ? Math.min(height-padding-block,height*d.padding_pct/100) : (height-block)/2;
  ctx.fillStyle=d.fg;
  for (const line of lines) {
    top+=line.gap;
    let x=padding+(d.align==="center" ? (available-line.width)/2 : 0);
    const extra=d.align==="justify" && !line.last && line.words.length>1 ? (available-line.width)/(line.words.length-1):0;
    const largest=line.words.reduce((a,b)=>a.size>=b.size?a:b);
    ctx.font=largest.font;
    const metrics=ctx.measureText("Mg");
    const y=top+(line.height+metrics.fontBoundingBoxAscent-metrics.fontBoundingBoxDescent)/2;
    for (const [i,word] of line.words.entries()) {
      if (i) x+=extra+word.space;
      ctx.font=word.font;ctx.fillText(word.text,x,y);x+=word.width;
    }
    top+=line.height;
  }
  return "";
}
const labels:Record<string,string>={layout:"Layout",ratio:"Aspect ratio",font:"Font",align:"Alignment",body_px:"Font size",lead_weight:"Opening weight",body_weight:"Body weight",lead_scale:"Opening scale",padding_pct:"Margins (%)",line_height:"Line spacing",para_em:"Paragraph spacing",fg:"Text colour",bg:"Background colour"};
export function AdaptiveCard({card,edit}:{card:TextCard & {design:CardDesign};edit:(c:TextCard)=>void}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const d=card.manualDesign || card.design;
  const [error,setError]=useState(""),[downloadError,setDownloadError]=useState("");
  useLayoutEffect(()=>{if(canvas.current) setError(paint(canvas.current,card,d));setDownloadError("");},[card,d]);
  function update<K extends keyof CardDesign>(key:K,value:CardDesign[K]) {edit({...card,manualDesign:{...d,[key]:value}});}
  const [w,h]=d.ratio.split(":").map(Number);
  return <>
    <details><summary>Card design · {card.manualDesign?"Manual":d.basis==="fallback"?"Automatic fallback":"Automatic"}</summary>
      {Object.entries(designOptions).map(([k,values])=><label key={k}>{labels[k]}<select value={String(d[k as keyof CardDesign])}
        onChange={e=>update(k as keyof CardDesign,e.target.value as CardDesign[keyof CardDesign])}>{values.map(v=><option key={v} value={v}>{v.replaceAll("_"," ")}</option>)}</select></label>)}
      {Object.entries(designBounds).map(([k,[min,max,step]])=><label key={k}>{labels[k]}<input type="range" min={min} max={max} step={step} value={Number(d[k as keyof CardDesign])}
        onChange={e=>update(k as keyof typeof designBounds,e.target.valueAsNumber)}/><output>{d[k as keyof typeof designBounds]}</output></label>)}
      {(["bg","fg"] as const).map(k=><label key={k}>{labels[k]}<input type="color" value={d[k]} onChange={e=>update(k,e.target.value)}/></label>)}
      {card.manualDesign && <button type="button" className="btn" onClick={()=>edit({...card,manualDesign:undefined})}>Reset to generated design</button>}
    </details>
    <canvas ref={canvas} aria-label="Text card preview" role="img" style={{width:"100%",height:"auto",display:error?"none":"block"}}>{card.card_headline} {card.card_body}</canvas>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="btn" disabled={Boolean(error) || !card.card_headline.trim() || !card.card_body.trim()} onClick={async()=>{
      if (!canvas.current) return;
      try {await downloadCanvas(canvas.current);} catch {setDownloadError("PNG export failed. Try downloading again.");}
    }}>Download PNG · 2160 × {2*Math.round(1080*h/w)}</button>
    {downloadError && <p role="alert">{downloadError}</p>}
  </>;
}
