import { AdaptiveCard } from "./adaptive-card";
import { exportTextCard } from "./export-text-card";
import { useRef,useState,type RefObject } from "react";
import type { TextCard } from "@/lib/text-card";

export function TextCardEditor({card,edit,captionRef}:{card:TextCard;edit:(card:TextCard)=>void;captionRef:RefObject<HTMLTextAreaElement|null>}) {
  const preview=useRef<HTMLElement>(null);
  const [error,setError]=useState("");
  return <div className="card-copy-editor">
    <input type="hidden" name="draft" value={JSON.stringify(card)}/>
    <label>Post caption<textarea id="write-editor" ref={captionRef} name="caption" rows={3}
      value={card.caption} onChange={e=>edit({...card,caption:e.target.value})}/></label>
    <label>Card headline<textarea name="card_headline" rows={2} value={card.card_headline}
      onChange={e=>edit({...card,card_headline:e.target.value})}/></label>
    <label>Card body<textarea name="card_body" rows={4} value={card.card_body}
      onChange={e=>edit({...card,card_body:e.target.value})}/></label>
    {card.card_footer!==undefined && <label>Card footer<input name="card_footer" value={card.card_footer}
      onChange={e=>edit({...card,card_footer:e.target.value})}/></label>}
    {card.alt_text!==undefined && <label>Alt text<textarea rows={2} value={card.alt_text}
      onChange={e=>edit({...card,alt_text:e.target.value})}/></label>}
    {card.design ? <AdaptiveCard card={{...card,design:card.design}} edit={edit}/> : <><figure ref={preview} className="text-card-preview" aria-label="Text card preview">
      <div><strong>{card.card_headline}</strong><p>{card.card_body}</p>
      {card.card_footer && <small>{card.card_footer}</small>}</div>
    </figure>
    <button className="btn" type="button" disabled={!card.card_headline.trim() || !card.card_body.trim()} onClick={async()=>{
      if (!preview.current) return;
      setError("");
      try {await exportTextCard(preview.current);} catch(e){setError(e instanceof Error ? e.message : "PNG export failed.");}
    }}>Download PNG · 2160 × 2700</button></> }
    {error && <p role="alert">{error}</p>}
  </div>;
}
