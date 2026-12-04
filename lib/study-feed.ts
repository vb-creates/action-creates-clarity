import { scopeEvidence } from "./editorial-scope";
import type { DB } from "./db";
import { importStudy, STUDY_CREATORS } from "./study";
import { get, run } from "./sql";

type Row = Record<string, unknown>;
const obj = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const nonempty = (v: unknown): v is string => typeof v === "string" && !!v.trim();
const decimal = (v: unknown) => typeof v === "string" && /^\d+$/.test(v);
const secure = (v: unknown) => typeof v === "string" && URL.canParse(v) && new URL(v).protocol === "https:";
const list = (v: unknown): v is string[] => Array.isArray(v) && v.every(nonempty);
const inSet = (v: unknown, choices: string) => typeof v === "string" && choices.split(" ").includes(v);
const creator = (v: unknown) => STUDY_CREATORS.some(h => h === v);
const utc = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0,19) === v.slice(0,19);
const gaps = "full_post_text thread_posts article_body image_asset image_analysis video_asset transcript timed_video_analysis";
const counts = ["views","likes","replies","reposts","bookmarks","usual_n"];

function validRow(r: Row) {
  if (!creator(r.handle) || !decimal(r.id) || r.link !== `https://x.com/${r.handle}/status/${r.id}` || !utc(r.created_at)) return false;
  if (r.example !== undefined && r.example !== false) return false;
  if (!inSet(r.format,"short_post long_post thread article image_post video unknown") ||
      !inSet(r.text_state,"full excerpt unavailable") || !list(r.missing) || !r.missing.every(g => inSet(g,gaps))) return false;
  if ((r.text_state === "full") !== nonempty(r.text) || (r.text_state === "excerpt") !== nonempty(r.excerpt) ||
      (r.text_state !== "full" && r.text !== undefined) || (r.text_state !== "excerpt" && r.excerpt !== undefined)) return false;
  if (r.missing.includes("full_post_text") !== (r.text_state !== "full")) return false;
  for (const k of counts) if (r[k] != null && !(Number.isSafeInteger(r[k]) && Number(r[k]) >= 0)) return false;
  if (r.usual != null && !(typeof r.usual === "number" && Number.isFinite(r.usual) && r.usual >= 0)) return false;
  if (r.author_id !== undefined && !decimal(r.author_id) || r.measured_at !== undefined && !utc(r.measured_at)) return false;
  for (const k of ["avatar","article_url","article_cover_url"]) if (r[k] !== undefined && !secure(r[k])) return false;
  for (const k of ["name","usual_note","topic","pattern","hook","hypothesis","article_title","transcript","article_body"]) if (r[k] !== undefined && !nonempty(r[k])) return false;
  const media = r.images === undefined ? [] : r.images;
  if (!Array.isArray(media) || !media.every(m => obj(m) && (m.type === "photo" ? secure(m.url) : m.type === "video" && secure(m.preview) && (m.url === undefined || secure(m.url))))) return false;
  for (const k of ["thread_complete","article_complete"]) if (r[k] !== undefined && typeof r[k] !== "boolean") return false;
  if (r.article_cover_url !== undefined && (r.format!=="article" || !media.some(m=>m.type==="photo" && m.url===r.article_cover_url))) return false;
  if ((r.thread_posts !== undefined || r.thread_complete !== undefined) && r.format !== "thread") return false;
  if ((r.article_complete !== undefined || r.article_body !== undefined || r.article_url !== undefined || r.article_title !== undefined) && r.format !== "article") return false;
  const thread = r.thread_posts;
  if (thread !== undefined && (!Array.isArray(thread) || !thread.length || thread[0]?.link !== r.link ||
      !thread.every(p => obj(p) && nonempty(p.text) && typeof p.link === "string" && new RegExp("^https://x\\.com/"+r.handle+"/status/\\d+$").test(p.link)) ||
      new Set(thread.map(p => p.link)).size !== thread.length)) return false;
  if (r.thread_complete && (!Array.isArray(thread) || thread.length < 2) || r.article_complete && !nonempty(r.article_body)) return false;
  const photo = media.some(m => m.type === "photo"), video = media.some(m => m.type === "video" && secure(m.url));
  const available: Record<string,boolean> = { post_text:r.text_state==="full", excerpt:r.text_state==="excerpt", thread_posts:r.thread_complete===true,
    article_body:r.article_complete===true, image:photo, transcript:nonempty(r.transcript), timed_video:video };
  let basis: string[] = [];
  if (r.analysis !== undefined) {
    const a = r.analysis;
    if (!obj(a) || !list(a.basis) || !a.basis.length || !a.basis.every(k => available[k] === true) || !list(a.steps) || !a.steps.length) return false;
    if (!["pacing","presentation","teaching"].every(k => a[k] === undefined || nonempty(a[k]))) return false;
    basis = a.basis;
  }
  const required: Record<string, boolean> = {};
  if (r.format === "thread") required.thread_posts = !available.thread_posts;
  if (r.format === "article") required.article_body = !available.article_body;
  if (r.format === "image_post" || photo) Object.assign(required,{image_asset:!photo,image_analysis:!basis.includes("image")});
  if (r.format === "video" || media.some(m => m.type==="video")) Object.assign(required,{video_asset:!video,transcript:!available.transcript,timed_video_analysis:!basis.includes("timed_video")});
  const missing = r.missing;
  return Object.entries(required).every(([k,v]) => missing.includes(k) === v);
}

function valid(body: Row) {
  if (body.schema_version !== 2 || body.fixture !== undefined && body.fixture !== false || !utc(body.generated_at) ||
      body.generated_at.length !== 24 || !Array.isArray(body.creator_results) || body.creator_results.length !== 3 || !Array.isArray(body.rows)) return false;
  const results = body.creator_results;
  if (!results.every(c => obj(c) && creator(c.handle) && (c.status === "ok" || c.status === "error" && typeof c.error_code === "string" && /^[\w-]{1,64}$/.test(c.error_code))) ||
      new Set(results.map(c=>c.handle)).size !== 3) return false;
  const ok = results.filter(c=>c.status==="ok").map(c=>c.handle);
  return body.rows.every(r => obj(r) && ok.includes(r.handle) && validRow(r)) && new Set(body.rows.map(r=>r.id)).size === body.rows.length;
}

export function acceptStudyFeed(db: DB, body: Row, size = JSON.stringify(body).length) {
  const id = body.request_id;
  if (typeof id !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return false;
  db.exec("BEGIN IMMEDIATE");
  try {
    const req = get(db,"SELECT stamp FROM study_requests WHERE id=?", [id]);
    if (!req) { db.exec("ROLLBACK"); return false; }
    const conflict = (r: Row) => {
      const known = get(db,"SELECT link FROM study_sources WHERE id=?", [String(r.id)]);
      return known && known.link !== r.link;
    };
    if (size >= 60000 || !valid(body) || (body.rows as Row[]).some(conflict)) {
      run(db,"UPDATE study_requests SET state='failed',note='Invalid Study delivery' WHERE id=? AND stamp=''",[id]);
      db.exec("COMMIT"); return false;
    }
    const stamp = String(body.generated_at);
    // Replaying an already accepted feed can safely attest legacy rows at the
    // identical stamp. Never infer a revision from retained historical text.
    if (String(req.stamp)===stamp) {
      for (const row of body.rows as Row[]) {
        run(db,"UPDATE study_sources SET raw=json_set(raw,'$.acc_scope',json(?)) WHERE id=? AND stamp=? AND json_extract(raw,'$.acc_scope') IS NULL AND (SELECT count(*) FROM study_requests WHERE stamp=?)=1",
          [JSON.stringify(scopeEvidence(row,id,body.longpost_rule===2)),String(row.id),stamp,stamp]);
      }
      db.exec("COMMIT"); return false;
    }
    if (String(req.stamp) > stamp) { db.exec("ROLLBACK"); return false; }
    const rows = body.rows as Row[];
    for (const row of rows) mergeRow(db,row,stamp,body.longpost_rule === 2,id);
    const errors = (body.creator_results as Row[]).filter(r=>r.status==="error");
    const state = errors.length===3 ? "failed" : errors.length ? "partial" : rows.length ? "imported" : "empty";
    const note = [rows.length+" examples", ...errors.map(r=>r.handle+" ("+r.error_code+")")].join(" · ");
    run(db,"UPDATE study_requests SET stamp=?,state=?,note=? WHERE id=?",[stamp,state,note,id]);
    db.exec("COMMIT"); return true;
  } catch(e) { db.exec("ROLLBACK"); throw e; }
}

function mergeRow(db: DB, row: Row, stamp: string, longpostRule: boolean, revision:string) {
  const id = String(row.id);
  const prior = get(db,"SELECT link,raw,stamp FROM study_sources WHERE id=?", [id]);
  if (prior && String(prior.stamp) >= stamp) return;
  const previous: Row = prior ? JSON.parse(String(prior.raw)) : {};
  const legacy = !prior && get(db,"SELECT example FROM study_examples WHERE link=?", [String(row.link)]);
  if (legacy) {
    const old = JSON.parse(String(legacy.example));
    Object.assign(previous,{excerpt:old.text,images:old.images,avatar:old.avatar,name:old.name,likes:old.likes,reposts:old.reposts,pattern:old.pattern,topic:old.topic});
  }
  const merged = {...previous};
  for (const [key,value] of Object.entries(row)) if (value != null && !(Array.isArray(value) && !value.length && key==="images")) merged[key]=value;
  merged.acc_scope=scopeEvidence(row,revision,longpostRule);
  merged.verified_full = row.text_state === "full" || previous.verified_full === true ||
    previous.text_state === "full" && Array.isArray(previous.missing) && !previous.missing.includes("full_post_text");
  // Bind the attestation to the text it describes. A newer unmarked full row
  // must never inherit an older row's long-post proof.
  if (row.text_state === "full") merged.longpost_rule = longpostRule || row.longpost_rule === 2 ? 2 : null;
  else merged.longpost_rule = previous.longpost_rule;
  if (previous.text && !row.text && merged.verified_full) merged.text_state="full";
  if (!merged.verified_full) delete merged.text;
  if (previous.thread_complete && !row.thread_complete) Object.assign(merged,{thread_complete:true,thread_posts:previous.thread_posts});
  if (previous.article_complete && !row.article_complete) Object.assign(merged,{article_complete:true,article_body:previous.article_body});
  if (previous.excerpt && merged.text_state === "unavailable") merged.text_state = "excerpt";
  if (previous.format && merged.format === "unknown") merged.format = previous.format;
  if (merged.text_state==="full") delete merged.excerpt;
  run(db,`INSERT INTO study_sources(id,link,stamp,raw) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET stamp=excluded.stamp,raw=excluded.raw`,
    [id,String(row.link),stamp,JSON.stringify(merged)]);
  importStudy(db,[merged],true);
}
