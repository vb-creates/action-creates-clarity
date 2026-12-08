// Offline preview of V4.2 idea type and founder pattern ranking.
// Reads a local database or a saved brief. Prints ids, structure and reach multiple only.
// Does not call the network and does not write.
//
//   node scripts/run.js tsx scripts/preview-v42-patterns.ts --db data/acc.sqlite
//   node scripts/run.js tsx scripts/preview-v42-patterns.ts --db data/acc.sqlite --request 8981f205
//   node scripts/run.js tsx scripts/preview-v42-patterns.ts --db data/acc.sqlite --subject "divided my day into 3 (4 hour) batches"
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { classifyIdeaType } from "../lib/idea-type";
import { patternMultiples, rankFounderPatterns } from "../lib/study-writer";
import { structureType } from "../lib/winner-learning";

const dbFlag = process.argv.indexOf("--db");
const file = path.resolve(dbFlag >= 0 ? process.argv[dbFlag + 1] || "" : process.env.ACC_DB_PATH?.trim() || path.join(process.cwd(), "data", "acc.sqlite"));
const subjects: string[] = [];
const requests: string[] = [];
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--subject") subjects.push(process.argv[++i] || "");
  else if (process.argv[i] === "--request") requests.push(process.argv[++i] || "");
}
if (!fs.existsSync(file)) {
  console.error("Database not found. Pass --db path/to/acc.sqlite");
  process.exit(1);
}
const db = new DatabaseSync(file, {readOnly: true});
const baseline = Number(db.prepare("SELECT value FROM settings WHERE key='content_usual_views'").get()?.value || 0);
const storedN = Number(db.prepare("SELECT value FROM settings WHERE key='content_usual_n'").get()?.value);
const measured = (db.prepare("SELECT id, text, views, created_at, measured_at FROM content_posts WHERE text_state='full' AND removed=0 AND example=0").all() as {id: string; text: string; views: number | null; created_at: string | null; measured_at: string | null}[])
  .filter(post => post.text?.trim());
const multiples = patternMultiples(measured.map(post => ({
  id: post.id, views: post.views == null ? 0 : Number(post.views), createdAt: post.created_at || "", measuredAt: post.measured_at || "",
})), baseline > 0 ? baseline : null, Number.isFinite(storedN) ? storedN : null);
const posts = measured.map(post => ({
  id: "post:" + post.id,
  text: post.text,
  reach: multiples.get(post.id) || 0,
  structure: structureType(post.text),
}));

function show(label: string, subject: string, anchor: string, skipId = "") {
  const idea = classifyIdeaType(subject, anchor);
  const ranked = rankFounderPatterns(posts.filter(post => post.id !== skipId), idea);
  console.log(label);
  console.log("idea_type " + idea);
  if (!ranked.length) console.log("(no compatible founder pattern)");
  for (const post of ranked) console.log(post.id + " " + post.structure + " " + Number(post.reach.toFixed(2)));
  console.log("");
}

const focus = requests.length ? requests : ["8981f205", "672f64b5", "37700747"];
const rows = db.prepare("SELECT request_id, sent FROM study_write_v3").all() as {request_id: string; sent: string}[];
let shown = 0;
for (const row of rows) {
  if (!focus.some(prefix => row.request_id.startsWith(prefix))) continue;
  let sent: Record<string, unknown>;
  try { sent = JSON.parse(row.sent); }
  catch { continue; }
  const controls = sent.controls && typeof sent.controls === "object" ? sent.controls as {subject?: {text?: string}} : {};
  const subject = controls.subject?.text || "";
  const anchor = typeof sent.winnerOriginal === "string" ? sent.winnerOriginal : "";
  if (!subject && !anchor) continue;
  const anchorId = typeof sent.anchor_post === "string" ? sent.anchor_post : "";
  show("request " + row.request_id, subject || anchor, subject ? anchor : "", anchorId);
  shown++;
}
for (const subject of subjects) show("subject", subject, "");
if (!shown && !subjects.length) console.log("No matching V4.2 requests. Pass --request <id-prefix> or --subject \"...\".");
db.close();
