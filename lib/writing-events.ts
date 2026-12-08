import type { DB } from "./db";
import { REVIEW_REASON_MAX, reviewReasonLength } from "./writing-feedback";
import { all, get, run, str } from "./sql";

export function ensureWritingEvents(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS writing_events(
    id INTEGER PRIMARY KEY, scope TEXT NOT NULL, request_id TEXT NOT NULL DEFAULT '',
    revision INTEGER, action TEXT NOT NULL CHECK(action IN ('saved','approved','rejected','send_opened')),
    edit_id INTEGER REFERENCES voice_edits(id), send_id INTEGER REFERENCES content_sends(id),
    authored INTEGER NOT NULL DEFAULT 0,
    reason TEXT NOT NULL DEFAULT '', feedback_scope TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS writing_events_request ON writing_events(request_id,id);
  CREATE INDEX IF NOT EXISTS writing_events_scope ON writing_events(scope,action,id);
  CREATE TRIGGER IF NOT EXISTS keep_identical_sample_versions BEFORE UPDATE ON content_samples
  WHEN OLD.sample=NEW.sample AND OLD.request_id<>'' AND OLD.request_id<>NEW.request_id BEGIN
    INSERT INTO content_sample_history(cache_key,sample,pattern,sources,request_id,example,created_at)
      VALUES(OLD.cache_key,OLD.sample,OLD.pattern,OLD.sources,OLD.request_id,OLD.example,OLD.created_at);
  END;`);
  if (!all(db,"PRAGMA table_info(writing_events)").some(column=>column.name==="feedback_scope")) {
    db.exec("ALTER TABLE writing_events ADD COLUMN feedback_scope TEXT NOT NULL DEFAULT ''");
  }
}

export function writingTransaction<T>(db:DB, work:()=>T):T {
  db.exec("SAVEPOINT writing_interaction");
  try {
    const result=work();
    db.exec("RELEASE writing_interaction");
    return result;
  } catch (error) {
    db.exec("ROLLBACK TO writing_interaction");
    db.exec("RELEASE writing_interaction");
    throw error;
  }
}

// Only successfully cached originals are attributable. Raw rejected deliveries can exist in study_write_v3.
export const originalsSQL=`SELECT cache_key,request_id,sample,pattern,created_at FROM content_samples WHERE example=0 AND request_id<>''
  UNION ALL SELECT cache_key,request_id,sample,pattern,created_at FROM content_sample_history WHERE example=0 AND request_id<>''`;

function original(db:DB,scope:string,id:string) {
  if (!id) return;
  return get(db,`SELECT sample FROM (${originalsSQL}) WHERE request_id=? AND
    (cache_key=? OR (?='main' AND cache_key NOT LIKE 'study-outline:%')) LIMIT 1`,[id,scope,scope]);
}

export function lastSavedRequest(db:DB,scope:string) {
  return str(get(db,"SELECT request_id FROM writing_events WHERE scope=? AND action='saved' ORDER BY id DESC LIMIT 1",[scope])?.request_id);
}

export function recordWritingSave(db:DB,scope:string,revision:number|null,requestId:string,previous:string,body:string,first:boolean) {
  const sample=original(db,scope,requestId);
  const origin=sample ? requestId : "";
  const last=get(db,"SELECT request_id,authored FROM writing_events WHERE scope=? AND action='saved' ORDER BY id DESC LIMIT 1",[scope]);
  // Replacing an editor with a different generation starts that generation's comparison.
  const before=sample && (first || origin!==last?.request_id) ? str(sample.sample) : previous;
  const authored=scope==="main" && !requestId && (!previous || last?.authored===1);
  if (body===previous && ((!body && !origin) || last && last.request_id===origin)) return;
  let editId:number|null=null;
  if (before!==body) {
    editId=run(db,"INSERT INTO voice_edits(kind,source_id,draft,final_text,created_at) VALUES(?,?,?,?,?)",
      [scope==="main" ? "content" : "writing_save",scope==="main" ? 1 : Number(scope.split(":")[1]),before,body,new Date().toISOString()]);
  }
  run(db,"INSERT INTO writing_events(scope,revision,request_id,action,edit_id,authored) VALUES(?,?,?,'saved',?,?)",[scope,revision,origin,editId,Number(authored)]);
}

export function reviewWriting(db:DB,scope:string,id:string,action:"approved"|"rejected",reason="",preferred="",general=false) {
  const sample=original(db,scope,id);
  if (!["approved","rejected"].includes(action) || !sample) throw Error("This sample is unavailable for review.");
  const note=action==="rejected" ? reason : "";
  if(reviewReasonLength(note)>REVIEW_REASON_MAX) throw Error("Keep the reason within 1,000 characters. The full reason has not been saved.");
  const comparison=action==="rejected" && preferred.trim() && preferred!==sample.sample ? preferred : "";
  const feedbackScope=general && (note.trim() || comparison) ? "general" : "";
  writingTransaction(db,()=>{
    const latest=get(db,`SELECT e.action,e.reason,e.feedback_scope,v.final_text FROM writing_events e
      LEFT JOIN voice_edits v ON v.id=e.edit_id WHERE e.request_id=? AND e.action IN ('approved','rejected') ORDER BY e.id DESC LIMIT 1`,[id]);
    if (latest?.action===action && latest.reason===note && latest.feedback_scope===feedbackScope && str(latest.final_text)===comparison) return;
    const edit=comparison ? run(db,"INSERT INTO voice_edits(kind,source_id,draft,final_text,created_at) VALUES(?,?,?,?,?)",
      ["writing_review",scope==="main" ? 1 : Number(scope.split(":")[1]),str(sample.sample),comparison,new Date().toISOString()]) : null;
    run(db,"INSERT INTO writing_events(scope,request_id,action,reason,edit_id,feedback_scope) VALUES(?,?,?,?,?,?)",[scope,id,action,note,edit,feedbackScope]);
  });
}

export function reviewState(db:DB,id:string) {
  return str(get(db,"SELECT action FROM writing_events WHERE request_id=? AND action IN ('approved','rejected') ORDER BY id DESC LIMIT 1",[id])?.action);
}

export function linkWritingSend(db:DB,scope:string,revision:number|null,requestId:string,sendId:number) {
  if (!sendId) return;
  const id=original(db,scope,requestId) ? requestId : "";
  if (get(db,"SELECT 1 FROM writing_events WHERE scope=? AND request_id=? AND send_id=? AND revision IS ?",[scope,id,sendId,revision])) return;
  run(db,"INSERT INTO writing_events(scope,revision,request_id,action,send_id) VALUES(?,?,?,'send_opened',?)",[scope,revision,id,sendId]);
}
