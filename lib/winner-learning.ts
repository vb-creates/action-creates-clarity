import type { DB } from "./db";
import { all, str } from "./sql";
import { hasCredentialMaterial } from "./credential-screen";
import { studyTerms } from "./study-outline";
import { COMPATIBLE, compatible, type StructureType } from "./study-v42-quality";
import { winnerPresentation, winnerVisualReview } from "./winner-visual";
import type { MediaItem } from "./content";

export { COMPATIBLE, compatible };
export type { IdeaType, StructureType } from "./study-v42-quality";

type Post = {id:string;text:string;createdAt:string;measuredAt:string;reach:number|null;textState:string;media?: MediaItem[]};
type Observation = {postId:string;ratio:number;age:string};
type Group = {label:string;count:number;above:number;median:number;examples:string[]};

function median(sorted: number[]) {
  const middle=Math.floor(sorted.length/2);
  return sorted.length%2 ? sorted[middle] : (sorted[middle-1]+sorted[middle])/2;
}

export function confirmedWinnerVariations(db: DB) {
  return all(db,`SELECT s.post_id, MIN(json_extract(p.settings,'$.winnerPostId')) AS original,
    MAX(p.draft_id) AS draft_id
    FROM content_sends s JOIN writing_events e ON e.send_id=s.id AND e.action='send_opened'
    LEFT JOIN study_write_preferences p ON e.scope='study-outline:'||p.draft_id
    JOIN content_posts c ON c.id=s.post_id AND c.example=0 AND c.removed=0 AND c.text_state='full'
    WHERE s.status='confirmed' AND replace(trim(s.text),char(13)||char(10),char(10))=replace(trim(c.text),char(13)||char(10),char(10))
    GROUP BY s.post_id HAVING COUNT(DISTINCT e.scope)=1 AND COUNT(json_extract(p.settings,'$.winnerPostId'))>0 AND s.post_id<>original`)
    .map(row=>({postId:str(row.post_id),original:str(row.original),draftId:Number(row.draft_id)}));
}

function observe(db:DB, posts:Post[]) {
  const ids=new Map(posts.map(post=>[post.id,post]));
  const captures=new Map<string,Map<string,{reach:number;distance:number}>>();
  function add(post:Post, at:string, reach:number|null) {
    const age=(Date.parse(at)-Date.parse(post.createdAt))/3600000;
    if (!Number.isFinite(age) || reach==null || !Number.isFinite(reach) || reach<0) return;
    const cohort=age>=36 && age<=60 ? {id:"48h",target:48} : age>=144 && age<=192 ? {id:"7d",target:168} : undefined;
    if (!cohort) return;
    const bucket=captures.get(cohort.id) ?? new Map<string,{reach:number;distance:number}>();
    const distance=Math.abs(age-cohort.target);
    if (distance<(bucket.get(post.id)?.distance ?? Infinity)) bucket.set(post.id,{reach,distance});
    captures.set(cohort.id,bucket);
  }
  for (const row of all(db,"SELECT post_id, measured_at, views FROM published_post_metrics WHERE views IS NOT NULL ORDER BY measured_at")) {
    const post=ids.get(str(row.post_id));
    if (post) add(post,str(row.measured_at),Number(row.views));
  }
  for (const post of posts) add(post,post.measuredAt,post.reach);
  const results=new Map<string,Observation[]>();
  for (const [age, bucket] of captures) {
    if (bucket.size<5) continue;
    const usual=median([...bucket.values()].map(x=>x.reach).sort((a,b)=>a-b));
    if (usual<=0) continue;
    for (const [postId,{reach}] of bucket) {
      const observation={postId,ratio:reach/usual,age};
      results.set(postId,[...(results.get(postId) || []),observation]);
    }
  }
  return results;
}

export function observedStructure(body:string) {
  const lines=body.trim().split(/\n+/u);
  if (lines.filter(line=>/^\s*(?:[•*–-]|\d+[.)])\s/u.test(line)).length>=2) return "List or numbered steps";
  if (lines[0]?.endsWith("?")) return "Question opening";
  if (/\b(?:not because|rather than|instead of|the difference between)\b/iu.test(body)) return "Contrast or reframing";
  if (/\b(?:i|my)\b/iu.test(body) && /\b(?:when i|years? ago|i used to|the first time|months? ago)\b/iu.test(body)) return "First-person story";
  return "";
}

const BULLET_LINE = /^\s*(?:[-•*–—▪◦])\s+\S/u;
const NUMBERED_LINE = /^\s*\d{1,2}[.)]\s+\S/u;
const PRICE = /(?:[$€£₹]\s*\d|\b\d+(?:\.\d{2})?\s*(?:usd|dollars?)\b)/iu;
const PITCH_LEAD = /\b(?:you get|what you get|includes?)\s*:\s*$/iu;

// Three or more questions, on their own lines, in one sentence, or as parallel leads.
export function questionStack(text: string) {
  const rows = text.split(/\n/u).map(line => line.trim()).filter(Boolean);
  if (rows.filter(line => line.endsWith("?")).length >= 2) return true;
  if ((text.match(/\?/gu) || []).length >= 3) return true;
  const leads = text.match(/(?:^|\n|(?<=[.!?])\s+)(?:how many|how would|what if|what would|why do|why would|who would)\b/giu) || [];
  return leads.length >= 3;
}

export function structureType(text: string): StructureType {
  const body = text.trim();
  const rows = body.split(/\n/u).map(line => line.trim()).filter(Boolean);
  const first = rows[0] || "";
  if (/\boffer stack\b/iu.test(body)) return "offer_stack";
  if (PRICE.test(body) || rows.some(line => PITCH_LEAD.test(line)) || rows.some(line => BULLET_LINE.test(line))) return "product_listicle";
  if (questionStack(body)) return "question_series";
  if (/^\s*(?:the\s+)?verdicts?\b/iu.test(first)) return "verdict_list";
  if (rows.filter(line => NUMBERED_LINE.test(line)).length >= 2) return "how_to_steps";
  if (/^\d+\s+\p{L}/u.test(first) && /\b(?:books?|models?|lessons?|ideas?|ways|things|rules|principles|habits|questions|posts|threads)\b/iu.test(first)) return "observation_list";
  if (/\b(?:not because|rather than|instead of|the difference between|whereas|unlike)\b/iu.test(body)) return "contrast_reframe";
  if (/\b(?:i|my)\b/iu.test(body) && /\b(?:when i|years? ago|i used to|the first time|months? ago|weeks? ago)\b/iu.test(body)) return "first_person_story";
  if (rows.length === 1 && first.length <= 80 && !first.endsWith("?")) return "one_liner";
  return "perspective_shift";
}

function phrases(text:string) {
  const terms=studyTerms(text);
  const matches=text.toLowerCase().match(/[\p{L}][\p{L}'’]+/gu) || [];
  return new Set(matches.flatMap((word,i)=>terms.has(word) && terms.has(matches[i+1]) ? [word+" "+matches[i+1]] : []));
}

export function winnerLearning(db:DB, posts:Post[], visible:ReadonlySet<string>) {
  const observations=observe(db,posts);
  const variations=confirmedWinnerVariations(db);
  const structureGroups=new Map<string,Set<string>>();
  const ideaGroups=new Map<string,Set<string>>();
  const add=(groups:Map<string,Set<string>>,label:string,id:string)=>{
    if (label) groups.set(label,(groups.get(label) ?? new Set()).add(id));
  };
  for (const post of posts) {
    if (post.textState!=="full" || !visible.has(post.id) || !observations.has(post.id) || hasCredentialMaterial(post.text)) continue;
    add(structureGroups,observedStructure(post.text),post.id);
    if (post.media?.length) {
      const presentation = winnerPresentation(post.media);
      const review = presentation.photos ? winnerVisualReview(db,post.id,post.media) : undefined;
      add(structureGroups,presentation.label,post.id);
      if (review?.current) add(structureGroups,review.format,post.id);
    }
    for (const phrase of phrases(post.text)) add(ideaGroups,phrase,post.id);
  }
  const byId=new Map(posts.map(post=>[post.id,post]));
  for (const variant of variations) {
    const original=byId.get(variant.original);
    if (!original || hasCredentialMaterial(original.text)) continue;
    const label=[...phrases(original.text)].find(phrase=>ideaGroups.has(phrase)) || [...phrases(original.text)][0];
    if (!label) continue;
    for (const id of [variant.original,variant.postId]) if (visible.has(id) && observations.has(id)) add(ideaGroups,label,id);
  }
  function summarize(groups:Map<string,Set<string>>): Group[] {
    return [...groups].flatMap(([label,ids])=>{
      const scores=[...ids].flatMap(id=>{
        const age=observations.get(id);
        const measurement=age?.find(item=>item.age==="7d") ?? age?.[0];
        return measurement ? [measurement] : [];
      }).sort((a,b)=>a.ratio-b.ratio);
      const above=scores.filter(score=>score.ratio>1).length;
      const midpoint=scores.length ? median(scores.map(item=>item.ratio)) : 0;
      return scores.length>=3 && above>=2 && above/scores.length>=2/3 && midpoint>1
        ? [{label,count:scores.length,above,median:midpoint,examples:scores.slice(-3).reverse().map(x=>x.postId)}] : [];
    }).sort((a,b)=>b.count-a.count || b.median-a.median || a.label.localeCompare(b.label));
  }
  const ideas=summarize(ideaGroups).filter((group,i,groups)=>groups.findIndex(other=>other.examples.join(",")===group.examples.join(","))===i);
  return {ideas:ideas.slice(0,6),structures:summarize(structureGroups).slice(0,6),observations,variations};
}

export function winnerAngleHistory(db:DB, original:string) {
  const variants=confirmedWinnerVariations(db).filter(item=>item.original===original);
  const earlier=[...new Set([
    ...variants.flatMap(item=>all(db,"SELECT text FROM content_posts WHERE id=?",[item.postId])),
    ...all(db,`SELECT c.body AS text FROM study_write_preferences p JOIN study_drafts c ON c.id=p.draft_id
      WHERE json_extract(p.settings,'$.winnerPostId')=? AND trim(c.body)!='' ORDER BY c.id DESC LIMIT 8`,[original]),
    ...all(db,`SELECT c.sample AS text FROM study_write_preferences p JOIN content_samples c ON c.cache_key='study-outline:'||p.draft_id
      WHERE json_extract(p.settings,'$.winnerPostId')=? ORDER BY p.draft_id DESC LIMIT 6`,[original]),
    ...all(db,"SELECT text FROM personal_rewrites WHERE post_id=? ORDER BY id DESC LIMIT 5",[original]),
  ].map(row=>str(row.text)).filter(text=>text.trim() && !hasCredentialMaterial(text)))]
    .slice(0,6).map(text=>Array.from(text.replace(/\s+/gu," ")).slice(0,180).join(""));
  const scores=variants.length && observe(db,all(db,`SELECT id,text,text_state,created_at,measured_at,views FROM content_posts
    WHERE example=0 AND removed=0`).map(row=>({id:str(row.id),text:str(row.text),textState:str(row.text_state),
    createdAt:str(row.created_at),measuredAt:str(row.measured_at),reach:row.views==null ? null : Number(row.views)})));
  const audience=scores ? variants.slice(0,6).flatMap(({postId})=>{
    const observed=scores.get(postId)?.at(-1);
    return observed ? [{post_id:postId,age:observed.age,reach_vs_usual:Number(observed.ratio.toFixed(2))}] : [];
  }) : [];
  return {earlier,audience};
}
