import type { StudyExample } from "./study";
import type { listIdeas, listJournal } from "./content";
import { hasCredentialMaterial } from "./credential-screen";

const stop = new Set("about after again also and are been being but can could did does don every first for from had has have how into its just like more most not only other our out she some than that the their them then there these they this those through too use very was were what when where which while who why will with would you your".split(" "));
function terms(value: string) {
  return new Set((value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter(word => !stop.has(word)));
}

export type Material = {key: string; label: string; text: string};

export function bestPassage(body: string, query: Set<string>) {
  // Bound individual passages, including long entries written as a single paragraph.
  const passages = body.split(/\n+/).flatMap(line => line.match(/.{1,850}(?:\s+|$)|.{1,850}/gu) || []);
  return passages.map(text => ({text: text.trim(), score: [...terms(text)].filter(word => query.has(word)).length}))
    .sort((a,b) => b.score - a.score)[0] || { text: "", score: 0 };
}

export const studyTerms = terms;

export function studySimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  let shared=0;
  for (const word of a) if (b.has(word)) shared++;
  return shared/Math.max(1,a.size+b.size-shared);
}

export function ideaPassage(body: string, history: readonly ReadonlySet<string>[], limit=850) {
  const original=body.trim();
  const segmenter=new Intl.Segmenter(undefined,{granularity:"sentence"});
  let best={text:"",score:-Infinity};
  // Notion supplies paragraph blocks separated by newlines.
  for (const paragraph of original.split(/\n+/u).map(line=>line.trim()).filter(Boolean)) {
    const sentences=Array.from(segmenter.segment(paragraph), item=>item.segment);
    for (let start=0;start<sentences.length;start++) {
      let text="";
      let substantive=0;
      for (let end=start;end<sentences.length;end++) {
        const sentence=sentences[end];
        if (Buffer.byteLength(text+sentence)>limit) {
          if (!text) {
            text=contextualPassage(sentence,new Set(),limit).text;
            substantive=Number((text.match(/\p{L}+/gu) || []).length>=8);
          }
          break;
        }
        text+=sentence;
        substantive+=Number((sentence.match(/\p{L}+/gu) || []).length>=8);
      }
      text=text.trim();
      if(!text) continue;
      const letters=(text.match(/\p{L}/gu) || []).length;
      const metadata=/^(?:[-*#]+\s*)?(?:status|source|accessed|timestamps?|id)\b\s*[:—-]/iu.test(text);
      const noise=(text.match(/https?:\/\/\S+|\d{1,2}:\d{2}|[$€£₹]\s*\d+|\|/gu) || []).length;
      const tokens=terms(text);
      const noveltyPenalty=Math.max(0,...history.map(prior=>studySimilarity(tokens,prior)));
      const vocabulary=Math.min(8,[...tokens].filter(word=>word.length<=30).length)/3;
      const score=Math.min(substantive,3)*3 + vocabulary + 2*letters/Array.from(text).length - Number(metadata)*7 - Math.min(noise,4)*2 - noveltyPenalty;
      if(score>best.score) best={text,score};
    }
  }
  return {...best,...(best.text!==original ? {cut:true as const} : {})};
}

export function contextualPassage(body: string, query: Set<string>, limit = 850, weight = (_term:string)=>1) {
  const original = body.trim();
  const segments = Array.from(new Intl.Segmenter(undefined, {granularity:"sentence"}).segment(original), item => item.segment);
  const score=(text:string)=>[...terms(text)].reduce((total,word)=>total+(query.has(word) ? weight(word) : 0),0);
  const ranked = segments.map((text, index) => ({index, score:score(text)}));
  const best = ranked.sort((a,b) => b.score-a.score)[0];
  if (!best || Buffer.byteLength(original)<=limit) return {text:original, score:score(original)};
  let start=best.index, end=start+1;
  let text=segments[start];
  if (Buffer.byteLength(text)>limit) {
    const words=[...text.matchAll(/\S+\s*/gu)];
    const pivot=Math.max(0,words.findIndex(word=>[...terms(word[0])].some(term=>query.has(term))));
    const prefix = words.slice(0,pivot).reduce((size,word)=>size+Buffer.byteLength(word[0]),0);
    const selected:string[]=[];
    let bytes=0;
    let skip=Math.max(0,prefix-Math.floor(limit/3));
    for (const [word] of words) {
      const size=Buffer.byteLength(word);
      if (skip>=size) {skip-=size;continue;}
      if (bytes+size>limit) break;
      selected.push(word);
      bytes+=size;
    }
    text=selected.join("");
    if (!text) {
      let bytes=0;
      for(const char of Array.from(segments[start])) {
        bytes+=Buffer.byteLength(char);
        if(bytes>limit) break;
        text+=char;
      }
    }
  } else {
    while (true) {
      const before=start>0 && Buffer.byteLength(segments[start-1]+text)<=limit;
      const after=end<segments.length && Buffer.byteLength(text+segments[end])<=limit;
      if (!before && !after) break;
      if (before) text=segments[--start]+text;
      if (after && Buffer.byteLength(text+segments[end])<=limit) text+=segments[end++];
    }
  }
  return {text:text.trim(),score:best.score,cut:true as const};
}
export function findStudyMaterial(example: StudyExample, journals: ReturnType<typeof listJournal>, ideas: ReturnType<typeof listIdeas>, ideaId: number, day: string, allowTodayFallback = true) {
  const selected = ideas.find(item => item.id === ideaId);
  if (ideaId && !selected) throw new Error("The selected idea is unavailable.");
  const query = terms([example.topic, example.text, example.evidence, selected?.text || ""].join(" "));
  const notes: Material[] = [
    ...journals.filter(entry => entry.body.trim() && !hasCredentialMaterial(entry.body)).map(entry => ({key:`Journal #${entry.id}`, label:`Journal #${entry.id} · ${entry.day}`,text:entry.body})),
    ...ideas.filter(item=>!hasCredentialMaterial(item)).map(item => ({key:`Idea Bank #${item.id}`,label:`Idea Bank #${item.id}`,text:[item.text,item.know,item.readerProblem,item.nextAction].filter(Boolean).join("\n")}))
  ];
  // Rank the best passage of each source so a long journal does not win by length alone.
  const ranked = notes.map(note => {
    return {...note, ...bestPassage(note.text, query)};
  }).filter(note=>note.score>0).sort((a,b)=>b.score-a.score);
  const primary = selected ? notes.find(n=>n.key === `Idea Bank #${selected.id}`)
    : ranked[0] || (allowTodayFallback ? notes.find(n=>n.label.endsWith(" · "+day)) : undefined);
  const chosen = primary ? [primary,...ranked.filter(n=>n.key !== primary.key && n.text !== primary.text).slice(0,2)] : [];
  return {key:primary?.key || (selected ? `Idea Bank #${selected.id}` : "My own idea"), chosen, material:chosen.map(n=>`[${n.label}]\n${n.text}`).join("\n\n")};
}

const formats: Record<string,string[]> = {
  "Short post":["Hook","Concrete takeaway"],
  "Long post":["Opening claim","Develop the reasoning","Practical conclusion"],
  Thread:["Opening post","One supporting point per reply","Final reply: action to try"],
  Article:["Lead and thesis","Section: reasoning and evidence","Closing implication"],
  Video:["Spoken hook","Spoken walkthrough","Closing line"],
  "Image post":["Caption hook","Visual explanation","Caption takeaway"]
};

// Research offers writing moves. Apply one only when the selected example supplies its cue.
function researchMove(example: StudyExample) {
  const evidence = example.evidence;
  if (example.handle === "thedankoe" && ["Article","Long post"].includes(example.format) && /\bbecause\b|\btherefore\b|^\s*(?:II?I?\.|#{1,3} )/im.test(evidence))
    return "State your thesis, explain why it holds, then test it against a concrete example.";
  if (example.handle === "Tim_Denning") {
    if (/\bI (?:learned|tried|remember|was)\b/i.test(evidence)) return "Start with a documented moment from your notes, then explain the practical lesson.";
    if (/^\s*\d+[.)]\s/m.test(evidence)) return "Give each numbered lesson one practical step the reader can try.";
  }
  if (example.handle === "AlexFinn" && /\b(demo|demonstrat\w*|discover\w*|tested|tutorial|walkthrough|built|step.by.step)\b/i.test(evidence))
    return "Introduce the discovery, demonstrate one step, and close with what the reader can try.";
  return "";
}

export function buildStudyOutline(example: StudyExample, material: string) {
  const sections = formats[example.format] || ["Opening","Development","Takeaway"];
  const steps = example.how.split(" → ").filter(Boolean);
  const blocks = sections.map((label,i) => {
    const start = Math.floor(i * steps.length / sections.length);
    const end = Math.floor((i+1) * steps.length / sections.length);
    const prompt = steps.slice(start,end).join(" → ");
    return `${label}\n${prompt ? "["+prompt+"]" : "[Write this section in your own words.]"}`;
  });
  // Mirror visible sections without using their wording or extrapolating an unseen ending.
  const points = example.evidence.split(/\n+/).filter(line => /^\s*(?:\d+[.)]|[IVX]+[.)]|[-•]|#{1,3})\s+/.test(line));
  if (points.length > 1 && ["Thread","Article","Long post"].includes(example.format)) {
    const unit = example.format === "Thread" ? "Reply" : "Section";
    blocks.splice(2,0,...points.map((_,i) => `${unit} ${i+1}\n[Develop your own point here.]`));
  }
  if (example.format === "Video") blocks.push("Suggested scenes for your recording\n[Open on camera with the question.]\n[Show your own process on screen.]\n[Close on the step the viewer can try.]");
  const lesson = researchMove(example);
  if (lesson) blocks.push("Writing technique to try\n"+lesson);
  if (material) {
    const passages = material.split(/\n\n(?=\[(?:Journal|Idea Bank) #)/);
    passages.forEach((passage,i) => {
      blocks[Math.min(i,sections.length-1)] += "\n\nFounder source material\n" + passage;
    });
  }
  else blocks[0] += "\n[VERIFICATION NEEDED] Add a Journal passage or idea supporting your point.";
  if (example.limitation) blocks.push("Source limits for this example\n"+example.limitation);
  blocks.push("[VERIFICATION NEEDED] Supply evidence for any personal result, statistic or experience before publishing.");
  return blocks.join("\n\n");
}
