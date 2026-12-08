import { ensureWritingEvents, recordWritingSave, writingTransaction } from "./writing-events";
import { buildStudyOutline, findStudyMaterial } from "./study-outline";
import { createHash, randomUUID } from "node:crypto";
import type { DB } from "./db";
import { listIdeas, listJournal, mediaList, patternHow, postDay } from "./content";
import { istDate } from "./ist";
import { all, get, run, str } from "./sql";

export const STUDY_CREATORS = ["thedankoe", "Tim_Denning", "AlexFinn"] as const;

export function studyCreator(handle: unknown, link: unknown) {
  const username = str(handle).replace(/^@/, "").toLowerCase();
  const match = /^https:\/\/x\.com\/(\w+)\/status\/(\d+)\/?$/i.exec(str(link));
  return match?.[1].toLowerCase() === username
    ? STUDY_CREATORS.find((creator) => creator.toLowerCase() === username) : undefined;
}

export function ensureStudy(db: DB) {
  ensureWritingEvents(db);
  db.exec(`
    CREATE TABLE IF NOT EXISTS study_requests(id TEXT PRIMARY KEY,state TEXT NOT NULL,note TEXT NOT NULL DEFAULT '',stamp TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS study_sources(id TEXT PRIMARY KEY,link TEXT NOT NULL UNIQUE,stamp TEXT NOT NULL,raw TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS study_examples (
      link TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, example TEXT NOT NULL, kept INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS study_drafts (
      id INTEGER PRIMARY KEY, link TEXT NOT NULL REFERENCES study_examples(link),
      material_key TEXT NOT NULL, material TEXT NOT NULL, body TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
      UNIQUE(link, material_key)
    );
    CREATE TABLE IF NOT EXISTS released_write_requests (
      request_id TEXT PRIMARY KEY,cache_key TEXT NOT NULL,pattern TEXT NOT NULL,created_at TEXT NOT NULL,
      format TEXT,sources TEXT,resolved INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS study_write_preferences(
      draft_id INTEGER PRIMARY KEY REFERENCES study_drafts(id), settings TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS study_write_v3(request_id TEXT PRIMARY KEY, sent TEXT NOT NULL, response TEXT);
    CREATE TABLE IF NOT EXISTS study_writes (
      draft_id INTEGER PRIMARY KEY REFERENCES study_drafts(id), request_id TEXT NOT NULL DEFAULT '',
      format TEXT NOT NULL DEFAULT '', sources TEXT NOT NULL DEFAULT '{}', note TEXT NOT NULL DEFAULT ''
    );
  `);
}

function metric(value: unknown) {
  return value != null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
}

function describe(row: Record<string, unknown>, handle: string, link: string) {
  const images = mediaList(row.images || row.media);
  const text = str(row.text || row.excerpt).trim();
  const tag = str(row.format).toLowerCase();
  let evidence = text;
  let format = "Text preview";
  let limitation = "Only an excerpt is available. The full length and ending are unknown.";
  if (/thread/.test(tag)) {
    format = "Thread";
    limitation = "Only the supplied post is available. The ordered thread is missing.";
    const parts: unknown = row.thread_posts;
    if (row.thread_complete === true && Array.isArray(parts) && parts.length > 1 &&
        parts[0]?.link === link && parts.every(part => part && studyCreator(handle, part.link) === handle &&
          typeof part.text === "string" && part.text.trim()) && new Set(parts.map(part => part.link)).size === parts.length) {
      evidence = parts.map(part => part.text).join("\n\n");
      limitation = "";
    }
  } else if (/article/.test(tag) || /https:\/\/x\.com\/i\/article\//.test(text)) {
    format = "Article";
    limitation = "The article body is missing. Only its introductory post can be studied.";
    if (row.article_complete === true && typeof row.article_body === "string" && row.article_body.trim()) {
      evidence = row.article_body.trim();
      limitation = "";
    }
  } else if (images.some(image => image.type === "video") || /video/.test(tag)) {
    format = "Video";
    limitation = "No transcript or timed footage. Only the supplied post and preview can be studied.";
    if (typeof row.transcript === "string" && row.transcript.trim()) {
      evidence = row.transcript.trim();
      limitation = "Transcript available. Visual pacing and cuts still require timed footage.";
    }
  } else if (images.length || /image|photo|carousel/.test(tag)) {
    format = "Image post";
    limitation = "Visual structure has not been analysed. Only the supplied copy and available images can be studied.";
  } else if (text && (row.text || /short|long/.test(tag) || text.length > 280)) {
    format = /long/.test(tag) || text.length > 280 ? "Long post" : "Short post";
    if (row.text && row.truncated !== true) limitation = "";
  }
  const lines = evidence.split(/\n+/).map(line => line.trim()).filter(Boolean);
  const question = /\?/.test(lines[0] || "");
  const list = lines.some(line => /^(?:\d+[.)]|[-•])\s/.test(line));
  const pattern = str(row.pattern).trim() || (list ? "List of steps" : question ? "Question and response" : "Opening and takeaway");
  const formats: Record<string, string> = {
    Article: "Introduce your thesis → Develop a section with your evidence → Close with a takeaway",
    Thread: "Open the thread with your idea → Develop one point per reply → Close with a takeaway",
    "Image post": "Introduce your idea → Describe the visual you will create → Write your caption",
    Video: "Open with your idea → Plan what to show or demonstrate → Write your closing line",
  };
  const steps = patternHow(pattern) || (list ? "Introduce the problem → List your steps → Give a practical takeaway"
    : question ? "Ask your question → Explore it with your experience → Give your answer"
    : formats[format] || "Introduce your idea → Give an example from your experience → Draw a lesson");
  const views = metric(row.views), usual = metric(row.usual);
  return { link, handle, name: str(row.name) || handle, avatar: str(row.avatar || row.avatar_url), text, images,
    posted: str(row.posted || row.created_at), day: postDay(str(row.posted || row.created_at)), likes: metric(row.likes),
    reposts: metric(row.reposts), ratio: views != null && usual && usual > 0 ? views / usual : null,
    measured: str(row.usual_note || row.usualNote), quote: str(row.quote_handle || row.quoteHandle),
    topic: str(row.topic), pattern, how: steps, format, limitation, evidence,
    observation: [str(row.hook), str(row.hypothesis), question ? "The visible opening asks a question." : "",
      list ? "The visible copy uses a list." : "", lines.length > 1 ? `The visible copy has ${lines.length} nonempty lines.` : ""].filter(Boolean).join(" "),
    usable: Boolean(evidence || images.length) };
}

export type StudyExample = ReturnType<typeof describe> & { kept: boolean };

export const UNANALYSED_STUDY = "No verified structural analysis was supplied for this example.";

export function importStudy(db: DB, rows: Record<string, unknown>[], versioned = false) {
  for (const row of rows) {
    const handle = studyCreator(row.handle, row.link);
    if (!handle || row.example) continue;
    const link = `https://x.com/${handle}/status/${str(row.link).split("/").filter(Boolean).pop()}`;
    if (!versioned && get(db,"SELECT 1 FROM study_sources WHERE link=?", [link])) continue;
    const evidenceFields = Object.entries(row).filter(([k]) => !["likes","views","reposts","replies","bookmarks","usual","usual_n","measured_at"].includes(k)).sort(([a],[b])=>a.localeCompare(b));
    const fingerprint = createHash("sha256").update(JSON.stringify([2,evidenceFields])).digest("hex");
    const cached = get(db,"SELECT example FROM study_examples WHERE link=? AND fingerprint=?", [link,fingerprint]);
    const example: ReturnType<typeof describe> = cached ? JSON.parse(String(cached.example)) : describe(row, handle, link);
    const views = metric(row.views), usual = metric(row.usual);
    Object.assign(example,{likes:metric(row.likes),reposts:metric(row.reposts),ratio:views!=null && usual && usual>0 ? views/usual : null});
    if (versioned) {
      example.how = UNANALYSED_STUDY;
      const labels: Record<string,string> = {short_post:"Short post",long_post:"Long post",thread:"Thread",article:"Article",video:"Video",image_post:"Image post",unknown:"Unknown"};
      example.format=labels[str(row.format)];
      const analysis = row.analysis as {steps:string[];teaching?:string;pacing?:string;presentation?:string} | undefined;
      if (analysis) {
        example.how=analysis.steps.join(" → ");
        example.observation=[row.hook,row.hypothesis,analysis.teaching,analysis.pacing,analysis.presentation].filter(Boolean).join(" ");
      }
      const missing = (row.missing as string[]).filter(k=>!(k==="full_post_text" && row.text || k==="article_body" && row.article_complete || k==="thread_posts" && row.thread_complete || k==="transcript" && row.transcript));
      example.limitation=missing.length ? "Missing: "+missing.map(k=>k.replaceAll("_"," ")).join(", ") : "";
      example.usable=true;
    }
    if (versioned && !cached) {
      const old = get(db,"SELECT example FROM study_examples WHERE link=?", [link]);
      if (old) {
        const before = JSON.parse(String(old.example)) as typeof example;
        if (row.views == null && row.usual == null) example.ratio ??= before.ratio;
      }
    }
    if (cached?.example === JSON.stringify(example)) continue;
    if (!example.usable) continue;
    run(db, `INSERT INTO study_examples(link,fingerprint,example,kept) VALUES(?,?,?,?)
      ON CONFLICT(link) DO UPDATE SET example=excluded.example,fingerprint=excluded.fingerprint`,
      [link, fingerprint, JSON.stringify(example), row.patternKept ? 1 : 0]);
  }
}

function storedExample(value: string, raw: string, kept: boolean): StudyExample {
  const example = JSON.parse(value) as ReturnType<typeof describe>;
  // Stored v2 examples without observed steps may predate the no-guessing rule.
  if (raw && !Array.isArray(JSON.parse(raw).analysis?.steps)) example.how=UNANALYSED_STUDY;
  return { ...example, kept };
}

export function studyExamples(db: DB): StudyExample[] {
  return all(db, "SELECT e.example,e.kept,s.raw FROM study_examples e LEFT JOIN study_sources s USING(link) ORDER BY e.link")
    .map(row=>storedExample(str(row.example),str(row.raw),Boolean(row.kept)));
}

export function openStudyDraft(db: DB, link: string, ideaId = 0, day = istDate()) {
  const row = get(db, "SELECT example FROM study_examples WHERE link=?", [link]);
  if (!row) throw new Error("This Study example is unavailable.");
  const example = JSON.parse(str(row.example)) as StudyExample;
  const { key, material } = findStudyMaterial(example,listJournal(db),listIdeas(db),ideaId,day);
  const outline = buildStudyOutline(example,material);
  run(db, "INSERT INTO study_drafts(link,material_key,material,body) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
    [link, key, material, outline]);
  return Number(get(db, "SELECT id FROM study_drafts WHERE link=? AND material_key=?", [link, key])?.id);
}

export function studyDrafts(db: DB) {
  return all(db, "SELECT d.*,e.example,e.kept,s.raw FROM study_drafts d JOIN study_examples e USING(link) LEFT JOIN study_sources s USING(link) ORDER BY d.id DESC").map(row => ({
    id: Number(row.id), revision: Number(row.revision), body: str(row.body), material: str(row.material),
    v3: str(row.material_key).startsWith("v3:"), source: str(row.material_key).replace(/^v3:/,""), example: storedExample(str(row.example),str(row.raw),Boolean(row.kept))
  }));
}

export function saveStudyDraft(db: DB, id: number, revision: number, body: string, requestId="") {
  return writingTransaction(db,()=>{
    const prior=get(db,"SELECT body FROM study_drafts WHERE id=? AND revision=?",[id,revision]);
    if (!prior) return false;
    db.prepare("UPDATE study_drafts SET body=?,revision=revision+1 WHERE id=? AND revision=?").run(body,id,revision);
    recordWritingSave(db,"study-outline:"+id,revision+1,requestId,str(prior.body),body,revision===0);
    return true;
  });
}

export function preserveConflictingOutline(db: DB, id: number, body: string) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = db.prepare(`INSERT INTO study_drafts(link, material_key, material, body)
    SELECT link, material_key || ' (recovered ' || ? || ')', material, ? FROM study_drafts WHERE id=?`)
    .run(randomUUID(), body, id);
    if (!result.changes) throw new Error("The original outline is unavailable.");
    const recovered=Number(result.lastInsertRowid);
    run(db,"INSERT INTO study_write_preferences(draft_id,settings) SELECT ?,settings FROM study_write_preferences WHERE draft_id=?",[recovered,id]);
    recordWritingSave(db,"study-outline:"+recovered,1,"","",body,true);
    db.exec("COMMIT");
    return recovered;
  } catch (error) {db.exec("ROLLBACK");throw error;}
}
