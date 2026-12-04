import { validDesign, type CardDesign } from "./card-design";
// The existing sample, draft and history columns can all hold the same document.
// The discriminator is interpreted only for a negotiated image-card outline.
export type TextCard = {
  image_kind: "text_card";
  design?:CardDesign;
  manualDesign?:CardDesign;
  caption: string;
  card_headline: string;
  card_body: string;
  card_footer?: string;
  alt_text?: string;
};

export const blankCard: TextCard = {image_kind:"text_card",caption:"",card_headline:"",card_body:""};
const planningHeading = /^\s*(?:#{1,6}\s*|[-*]\s+)?(?:\*\*)?(?:visual concept|image prompt|how to design|what the image should look like)(?:\*\*)?\s*(?:[:：]|$)/im;

function fields(value:unknown): TextCard | null {
  if (!value || typeof value!=="object") return null;
  const row=value as Record<string,unknown>;
  if (row.image_kind!=="text_card" || typeof row.caption!=="string" ||
      typeof row.card_headline!=="string" || typeof row.card_body!=="string" ||
      (row.card_footer!==undefined && typeof row.card_footer!=="string") ||
      (row.alt_text!==undefined && typeof row.alt_text!=="string")) return null;
  if (row.design!==undefined && !validDesign(row.design) || row.manualDesign!==undefined && (!row.design || !validDesign(row.manualDesign))) return null;
  return {image_kind:"text_card",...(validDesign(row.design)?{design:row.design}:{}),...(validDesign(row.manualDesign)?{manualDesign:row.manualDesign}:{}),caption:row.caption,card_headline:row.card_headline,card_body:row.card_body,
    ...(typeof row.card_footer==="string" ? {card_footer:row.card_footer}:{}),
    ...(typeof row.alt_text==="string" ? {alt_text:row.alt_text}:{})};
}

export function parseCardDraft(body:string):TextCard | null {
  try {return fields(JSON.parse(body));} catch {return null;}
}

export function finishedCard(row:Record<string,unknown>):TextCard | null {
  const card=fields(row);
  if (!card || row.manualDesign!==undefined || row.output_format!=="image_post" || row.sample!==undefined ||
      ![card.caption,card.card_headline,card.card_body].every(s=>s.trim()) ||
      [card.caption,card.card_headline,card.card_body,card.card_footer || "",card.alt_text || ""].some(s=>planningHeading.test(s))) return null;
  const style=row.style;
  if (style!==undefined) {
    const supported:Record<string,string>={theme:"dark_card",ratio:"4:5",align:"left",emphasis:"headline_bold"};
    if (!style || typeof style!=="object" || Array.isArray(style) ||
      !Object.entries(style).every(([key,value])=>Object.hasOwn(supported,key) && supported[key]===value)) return null;
  }
  return card;
}

export function writerSample(row:Record<string,unknown>):string {
  if (row.output_format==="image_post" && row.image_kind==="text_card") {
    const card=finishedCard(row);
    return card ? JSON.stringify(card) : "";
  }
  return typeof row.sample==="string" ? row.sample.trim() : "";
}

export function cardCopy(card:TextCard):string {
  return [card.caption,card.card_headline,card.card_body,card.card_footer].filter(Boolean).join("\n\n");
}
