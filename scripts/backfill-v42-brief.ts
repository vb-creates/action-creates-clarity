// Back-fill v42Brief onto stored V4.2 Study requests so pickup can re-check a delivery.
// Dry-run unless --apply is passed. Does not call the network or send a new write.
//
//   node scripts/run.js tsx scripts/backfill-v42-brief.ts
//   node scripts/run.js tsx scripts/backfill-v42-brief.ts --db data/acc.sqlite --apply
//
// The three deliveries that failed pickup are request ids starting with
// 8981f205, 672f64b5 and 37700747. The script updates every stored
// acc.study.writer.v4.2 row that is missing v42Brief, including those three.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { v42BriefFromStored } from "../lib/study-v3-result";

const apply = process.argv.includes("--apply");
const dbFlag = process.argv.indexOf("--db");
const file = path.resolve(dbFlag >= 0 ? process.argv[dbFlag + 1] || "" : process.env.ACC_DB_PATH?.trim() || path.join(process.cwd(), "data", "acc.sqlite"));
if (!file || !fs.existsSync(file)) {
  console.error("Database not found. Pass --db path/to/acc.sqlite");
  process.exit(1);
}

const db = new DatabaseSync(file, {readOnly: !apply});
if (apply) db.exec("BEGIN IMMEDIATE");
const rows = db.prepare("SELECT request_id, sent FROM study_write_v3").all() as {request_id: string; sent: string}[];
const planned: {id: string; idea: string; candidates: number}[] = [];
try {
for (const row of rows) {
  let sent: Record<string, unknown>;
  try { sent = JSON.parse(row.sent) as Record<string, unknown>; }
  catch { console.log(row.request_id + " skip invalid JSON"); continue; }
  const contract = sent.writer_contract && typeof sent.writer_contract === "object" ? sent.writer_contract as {id?: string} : undefined;
  if (contract?.id !== "acc.study.writer.v4.2") continue;
  const current = sent.v42Brief && typeof sent.v42Brief === "object" ? sent.v42Brief as {idea_type?: unknown} : undefined;
  if (typeof current?.idea_type === "string" && current.idea_type) {
    console.log(row.request_id + " already has v42Brief (" + current.idea_type + ")");
    continue;
  }
  const brief = v42BriefFromStored(sent);
  if (!brief || typeof brief.idea_type !== "string") {
    console.log(row.request_id + " skip could not build v42Brief");
    continue;
  }
  const candidates = Array.isArray(brief.pattern_candidates) ? brief.pattern_candidates.length : 0;
  planned.push({id: row.request_id, idea: brief.idea_type, candidates});
  console.log(row.request_id + " would store v42Brief idea_type=" + brief.idea_type + " candidates=" + candidates);
  if (apply) {
    db.prepare("UPDATE study_write_v3 SET sent=? WHERE request_id=?").run(JSON.stringify({...sent, v42Brief: brief}), row.request_id);
  }
}
if (apply) db.exec("COMMIT");
} catch (error) {
  if (apply) db.exec("ROLLBACK");
  throw error;
}
console.log((apply ? "updated " : "dry-run ") + planned.length + " V4.2 request" + (planned.length === 1 ? "" : "s") + " in " + file);
if (!apply) console.log("No rows were written. Re-run with --apply after checking the list.");
db.close();
