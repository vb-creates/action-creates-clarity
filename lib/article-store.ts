import type { DB } from "./db";
import { istDate, istStamp, shiftDay } from "./ist";
import { all, get, run, str } from "./sql";
import {
  OPEN_ARTICLE_STATUSES,
  PIECE_KEYS,
  articleStatusLabel,
  type ArticlePendingView,
  type ArticlePieceView,
  type ArticlePurpose,
  type ArticleRequestStatus,
  type ArticleResume,
  type ArticleSupportView,
  type ArticleView,
  type PieceKey,
} from "./article-status";
import { gapPlaceholders, methodLine, outlineMoves, resourceItems } from "./article-reading";

const PIECE_LABELS: Record<PieceKey, string> = {
  central_argument: "Central argument",
  title: "Title",
  reader_problem: "Reader problem",
  outline: "Outline",
  supports: "Supporting experience and knowledge",
  gaps: "Gaps",
};

export type Decision = {
  key: PieceKey;
  state: "proposed" | "accepted" | "edited" | "challenged";
  proposed: string;
  founder: string;
  challenge: string;
};

export function ensureArticleTables(db: DB) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS article_projects (
      id INTEGER PRIMARY KEY,
      topic TEXT NOT NULL DEFAULT '',
      topic_why TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'preparing',
      preparation_date TEXT NOT NULL,
      intended_date TEXT NOT NULL,
      intended_edited INTEGER NOT NULL DEFAULT 0,
      custom_instructions TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      synthesis_json TEXT NOT NULL DEFAULT '',
      emerging_json TEXT NOT NULL DEFAULT '',
      knowledge_refs TEXT NOT NULL DEFAULT '[]',
      decisions_json TEXT NOT NULL DEFAULT '[]',
      batch_checkpoint INTEGER NOT NULL DEFAULT 0,
      current_version_id INTEGER NOT NULL DEFAULT 0,
      approved_version_id INTEGER NOT NULL DEFAULT 0,
      writer_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS article_turns (
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL,
      position INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      text TEXT NOT NULL,
      skipped INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS article_turns_project ON article_turns(project_id, position);
    CREATE TABLE IF NOT EXISTS article_requests (
      id INTEGER PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      project_id INTEGER NOT NULL,
      purpose TEXT NOT NULL,
      status TEXT NOT NULL,
      count_requested INTEGER NOT NULL DEFAULT 0,
      brief_sha256 TEXT NOT NULL DEFAULT '',
      brief_json TEXT NOT NULL DEFAULT '',
      result_json TEXT NOT NULL DEFAULT '',
      error_code TEXT NOT NULL DEFAULT '',
      error_detail TEXT NOT NULL DEFAULT '',
      notion_brief_page TEXT NOT NULL DEFAULT '',
      notion_result_page TEXT NOT NULL DEFAULT '',
      wire_json TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      sent_at TEXT NOT NULL DEFAULT '',
      completed_at TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS article_requests_project ON article_requests(project_id, id);
    CREATE TABLE IF NOT EXISTS article_versions (
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL,
      source_type TEXT NOT NULL,
      parent_id INTEGER NOT NULL DEFAULT 0,
      request_id TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS article_versions_project ON article_versions(project_id, id);
    CREATE TABLE IF NOT EXISTS article_support (
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL UNIQUE,
      version_id INTEGER NOT NULL,
      request_id TEXT NOT NULL DEFAULT '',
      script TEXT NOT NULL DEFAULT '',
      cues_json TEXT NOT NULL DEFAULT '[]',
      x_caption TEXT NOT NULL DEFAULT '',
      posts_json TEXT NOT NULL DEFAULT '[]',
      edited_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS education_projects (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '',
      reader TEXT NOT NULL DEFAULT '',
      reader_problem TEXT NOT NULL DEFAULT '',
      transformation TEXT NOT NULL DEFAULT '',
      asset TEXT NOT NULL DEFAULT '',
      areas TEXT NOT NULL DEFAULT '',
      gaps TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'exploring',
      active INTEGER NOT NULL DEFAULT 0,
      synthesis_json TEXT NOT NULL DEFAULT '',
      writer_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS education_history (
      id INTEGER PRIMARY KEY,
      project_id INTEGER NOT NULL,
      before_json TEXT NOT NULL,
      after_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  addColumn(db, "article_projects", "education_id", "INTEGER NOT NULL DEFAULT 0");
  addColumn(db, "article_projects", "knowledge_json", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "article_projects", "audience_feedback", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "article_requests", "education_id", "INTEGER NOT NULL DEFAULT 0");
  addColumn(db, "article_requests", "post_id", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "article_projects", "source_post_id", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "article_projects", "resource_insights", "TEXT NOT NULL DEFAULT '[]'");
}

function addColumn(db: DB, table: string, column: string, definition: string) {
  const names = all(db, `PRAGMA table_info(${table})`).map((row) => str(row.name));
  if (!names.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

type ProjectRow = {
  id: number; topic: string; topic_why: string; status: string; preparation_date: string; intended_date: string;
  intended_edited: number; custom_instructions: string; notes: string; synthesis_json: string; emerging_json: string;
  knowledge_refs: string; decisions_json: string; batch_checkpoint: number; current_version_id: number;
  approved_version_id: number; writer_note: string; created_at: string; updated_at: string;
  education_id: number; knowledge_json: string; audience_feedback: string; source_post_id: string;
  resource_insights: string;
};

function projectRow(db: DB, id: number): ProjectRow | undefined {
  return get(db, "SELECT * FROM article_projects WHERE id=?", [id]) as ProjectRow | undefined;
}

export function articleRequestOpen(db: DB): boolean {
  const marks = OPEN_ARTICLE_STATUSES.map(() => "?").join(",");
  return Boolean(get(db, `SELECT 1 AS ok FROM article_requests WHERE status IN (${marks}) LIMIT 1`, [...OPEN_ARTICLE_STATUSES]));
}

export function createArticleProject(db: DB, now = new Date()) {
  const today = istDate(now);
  const stamp = istStamp(now);
  return run(db, `INSERT INTO article_projects(topic,topic_why,status,preparation_date,intended_date,created_at,updated_at)
    VALUES('','','preparing',?,?,?,?)`, [today, shiftDay(today, 1), stamp, stamp]);
}

export function setArticleTopic(db: DB, id: number, topic: string, why: string) {
  const clean = topic.trim();
  if (!clean) return false;
  db.prepare("UPDATE article_projects SET topic=?, topic_why=?, writer_note='', updated_at=? WHERE id=? AND status!='posted'")
    .run(clean, why.trim(), istStamp(), id);
  return true;
}

export function setArticleIntended(db: DB, id: number, day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  db.prepare("UPDATE article_projects SET intended_date=?, intended_edited=1, updated_at=? WHERE id=?").run(day, istStamp(), id);
  return true;
}

export function setArticleInstructions(db: DB, id: number, text: string) {
  db.prepare("UPDATE article_projects SET custom_instructions=?, updated_at=? WHERE id=?").run(text, istStamp(), id);
}

export function setWriterNote(db: DB, id: number, note: string) {
  db.prepare("UPDATE article_projects SET writer_note=?, updated_at=? WHERE id=?").run(note, istStamp(), id);
}

export function saveArticleNotes(db: DB, id: number, text: string, base: string) {
  const row = projectRow(db, id);
  if (!row) return { ok: false as const, conflict: false };
  if (row.notes !== base) return { ok: false as const, conflict: true, text: row.notes };
  db.prepare("UPDATE article_projects SET notes=?, updated_at=? WHERE id=?").run(text, istStamp(), id);
  return { ok: true as const };
}

function touch(db: DB, id: number) {
  db.prepare("UPDATE article_projects SET updated_at=? WHERE id=?").run(istStamp(), id);
}

export function saveArticleAnswer(db: DB, projectId: number, questionId: number, text: string, base: string) {
  const question = get(db, "SELECT id, position FROM article_turns WHERE id=? AND project_id=? AND source_type='ai_question'", [questionId, projectId]);
  if (!question) return { ok: false as const, conflict: false };
  const answer = get(db, "SELECT id, text FROM article_turns WHERE project_id=? AND position=? AND source_type='founder_answer'", [projectId, Number(question.position) + 1]);
  if (!answer) return { ok: false as const, conflict: false };
  if (str(answer.text) !== base) return { ok: false as const, conflict: true, text: str(answer.text) };
  db.prepare("UPDATE article_turns SET text=?, updated_at=? WHERE id=?").run(text, istStamp(), Number(answer.id));
  db.prepare("UPDATE article_turns SET skipped=0 WHERE id=? AND skipped=1").run(questionId);
  touch(db, projectId);
  return { ok: true as const, id: Number(answer.id) };
}

export function skipArticleQuestion(db: DB, projectId: number, questionId: number) {
  const changed = db.prepare("UPDATE article_turns SET skipped=1, updated_at=? WHERE id=? AND project_id=? AND source_type='ai_question'")
    .run(istStamp(), questionId, projectId).changes;
  if (changed) touch(db, projectId);
  return changed > 0;
}

export function markArticleReady(db: DB, id: number, now = new Date()) {
  const row = projectRow(db, id);
  if (!row || !row.topic.trim()) return false;
  const intended = row.intended_edited ? row.intended_date : shiftDay(istDate(now), 1);
  db.prepare("UPDATE article_projects SET status='ready', intended_date=?, updated_at=? WHERE id=? AND status IN ('preparing','ready','developing')")
    .run(intended, istStamp(now), id);
  return true;
}

export function markArticleDeveloping(db: DB, id: number) {
  db.prepare("UPDATE article_projects SET status='developing', updated_at=? WHERE id=? AND status='ready'").run(istStamp(), id);
}

function json<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

export function decisionsOf(db: DB, id: number): Decision[] {
  const row = projectRow(db, id);
  const stored = json<Decision[]>(row?.decisions_json || "[]", []);
  return PIECE_KEYS.map((key) => stored.find((item) => item.key === key) || { key, state: "proposed" as const, proposed: "", founder: "", challenge: "" });
}

export function saveArticleDecision(db: DB, id: number, key: PieceKey, state: Decision["state"], founder: string, challenge: string) {
  const row = projectRow(db, id);
  if (!row) return false;
  const decisions = decisionsOf(db, id).map((item) => item.key === key ? { ...item, state, founder, challenge } : item);
  db.prepare("UPDATE article_projects SET decisions_json=?, updated_at=? WHERE id=?").run(JSON.stringify(decisions), istStamp(), id);
  if (state === "accepted" || state === "edited") {
    const piece = decisions.find((item) => item.key === key)!;
    addArticleVersion(db, id, "founder_approved_argument", "", key, state === "edited" ? founder : piece.proposed, 0, false);
  }
  if (state === "edited" || state === "challenged") {
    const piece = decisions.find((item) => item.key === key)!;
    recordArticleCorrection(db, id, "", piece.proposed, state === "edited" ? founder : piece.proposed, state === "challenged" ? "rejected" : "saved", challenge);
  }
  return true;
}

export function recordArticleCorrection(db: DB, projectId: number, requestId: string, before: string, after: string, action: "saved" | "rejected" | "approved", reason = "") {
  let editId: number | null = null;
  if (before !== after) {
    editId = run(db, "INSERT INTO voice_edits(kind,source_id,draft,final_text,created_at) VALUES('article',?,?,?,?)", [projectId, before, after, new Date().toISOString()]);
  }
  if (action !== "saved" || editId) {
    run(db, "INSERT INTO writing_events(scope,request_id,action,edit_id,authored,reason) VALUES(?,?,?,?,1,?)", [
      `article:${projectId}`, requestId, action, editId, reason.slice(0, 500),
    ]);
  }
}

export function turnsOf(db: DB, projectId: number) {
  return all(db, "SELECT * FROM article_turns WHERE project_id=? ORDER BY position, id", [projectId]).map((row) => ({
    id: Number(row.id),
    position: Number(row.position),
    sourceType: str(row.source_type),
    text: str(row.text),
    skipped: Number(row.skipped) === 1,
  }));
}

export function answeredCount(db: DB, projectId: number) {
  const turns = turnsOf(db, projectId);
  return turns.filter((turn) => turn.sourceType === "founder_answer" && turn.text.trim() &&
    !turns.some((question) => question.sourceType === "ai_question" && question.skipped && question.position + 1 === turn.position)).length;
}

function nextPosition(db: DB, projectId: number) {
  return Number(get(db, "SELECT COALESCE(MAX(position),0) AS n FROM article_turns WHERE project_id=?", [projectId])?.n || 0);
}

export function addArticleQuestions(db: DB, projectId: number, questions: string[], instruction: string) {
  const stamp = istStamp();
  db.exec("BEGIN IMMEDIATE");
  try {
    let position = nextPosition(db, projectId);
    if (instruction.trim()) {
      const last = get(db, "SELECT text FROM article_turns WHERE project_id=? AND source_type='custom_instruction' ORDER BY position DESC LIMIT 1", [projectId]);
      if (str(last?.text) !== instruction) {
        position += 1;
        run(db, "INSERT INTO article_turns(project_id,position,source_type,text,created_at,updated_at) VALUES(?,?, 'custom_instruction',?,?,?)", [projectId, position, instruction, stamp, stamp]);
      }
    }
    for (const question of questions) {
      position += 1;
      run(db, "INSERT INTO article_turns(project_id,position,source_type,text,created_at,updated_at) VALUES(?,?, 'ai_question',?,?,?)", [projectId, position, question, stamp, stamp]);
      position += 1;
      run(db, "INSERT INTO article_turns(project_id,position,source_type,text,created_at,updated_at) VALUES(?,?, 'founder_answer','',?,?)", [projectId, position, stamp, stamp]);
    }
    const answered = answeredCount(db, projectId);
    const previous = Number(get(db, "SELECT batch_checkpoint FROM article_projects WHERE id=?", [projectId])?.batch_checkpoint || 0);
    const checkpoint = answered - previous >= 5 ? answered : previous;
    db.prepare("UPDATE article_projects SET batch_checkpoint=?, status=CASE WHEN status='ready' THEN 'preparing' ELSE status END, updated_at=? WHERE id=?")
      .run(checkpoint, stamp, projectId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export type StoredRequest = {
  id: number; requestId: string; projectId: number; educationId: number; postId: string; purpose: ArticlePurpose; status: ArticleRequestStatus;
  count: number; briefJson: string; resultJson: string; errorCode: string; errorDetail: string;
  briefPage: string; resultPage: string; wireJson: string; createdAt: string; sentAt: string;
};

function requestFrom(row: Record<string, unknown> | undefined): StoredRequest | null {
  if (!row) return null;
  return {
    id: Number(row.id), requestId: str(row.request_id), projectId: Number(row.project_id), educationId: Number(row.education_id || 0), postId: str(row.post_id), purpose: str(row.purpose) as ArticlePurpose,
    status: str(row.status) as ArticleRequestStatus, count: Number(row.count_requested), briefJson: str(row.brief_json),
    resultJson: str(row.result_json), errorCode: str(row.error_code), errorDetail: str(row.error_detail),
    briefPage: str(row.notion_brief_page), resultPage: str(row.notion_result_page), wireJson: str(row.wire_json),
    createdAt: str(row.created_at), sentAt: str(row.sent_at),
  };
}

export function openArticleRequest(db: DB, projectId?: number): StoredRequest | null {
  const marks = OPEN_ARTICLE_STATUSES.map(() => "?").join(",");
  const row = projectId
    ? get(db, `SELECT * FROM article_requests WHERE project_id=? AND status IN (${marks}) ORDER BY id DESC LIMIT 1`, [projectId, ...OPEN_ARTICLE_STATUSES])
    : get(db, `SELECT * FROM article_requests WHERE status IN (${marks}) ORDER BY id DESC LIMIT 1`, [...OPEN_ARTICLE_STATUSES]);
  return requestFrom(row);
}

export function articleRequest(db: DB, requestId: string) {
  return requestFrom(get(db, "SELECT * FROM article_requests WHERE request_id=?", [requestId]));
}

export function claimArticleRequest(db: DB, projectId: number, purpose: ArticlePurpose, count: number, requestId: string, educationId = 0, postId = "") {
  const existing = openArticleRequest(db);
  if (existing) return { request: existing, fresh: false };
  const stamp = istStamp();
  run(db, `INSERT INTO article_requests(request_id,project_id,education_id,post_id,purpose,status,count_requested,created_at,updated_at)
    VALUES(?,?,?,?,?,'prepared',?,?,?)`, [requestId, projectId, educationId, postId, purpose, count, stamp, stamp]);
  if (projectId) db.prepare("UPDATE article_projects SET writer_note='' WHERE id=?").run(projectId);
  if (educationId) db.prepare("UPDATE education_projects SET writer_note='' WHERE id=?").run(educationId);
  return { request: articleRequest(db, requestId)!, fresh: true };
}

export function updateArticleRequest(db: DB, requestId: string, patch: Partial<{
  status: ArticleRequestStatus; briefJson: string; briefSha: string; resultJson: string; errorCode: string; errorDetail: string;
  briefPage: string; resultPage: string; wireJson: string; sentAt: string; completedAt: string;
}>) {
  const sets: string[] = ["updated_at=?"];
  const params: (string | number)[] = [istStamp()];
  const map: [keyof typeof patch, string][] = [
    ["status", "status"], ["briefJson", "brief_json"], ["briefSha", "brief_sha256"], ["resultJson", "result_json"],
    ["errorCode", "error_code"], ["errorDetail", "error_detail"], ["briefPage", "notion_brief_page"],
    ["resultPage", "notion_result_page"], ["wireJson", "wire_json"], ["sentAt", "sent_at"], ["completedAt", "completed_at"],
  ];
  for (const [key, column] of map) {
    if (patch[key] !== undefined) { sets.push(`${column}=?`); params.push(patch[key] as string); }
  }
  params.push(requestId);
  db.prepare(`UPDATE article_requests SET ${sets.join(", ")} WHERE request_id=?`).run(...params);
}

export function rememberKnowledge(db: DB, projectId: number, ids: string[]) {
  const row = projectRow(db, projectId);
  if (!row) return;
  const current = json<string[]>(row.knowledge_refs, []);
  const next = [...new Set([...current, ...ids])];
  db.prepare("UPDATE article_projects SET knowledge_refs=? WHERE id=?").run(JSON.stringify(next), projectId);
}

export function storedSynthesis(db: DB, projectId: number) {
  const row = projectRow(db, projectId);
  if (!row?.synthesis_json.trim()) return null;
  const parsed = json<{
    central_argument?: string; outline?: string[]; emerging_arguments?: string[];
    unresolved_questions?: string[]; gaps?: string[]; knowledge_used?: string[];
  }>(row.synthesis_json, {});
  if (!parsed.central_argument && !parsed.outline) return null;
  const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  return {
    central_argument: typeof parsed.central_argument === "string" ? parsed.central_argument : "",
    outline: list(parsed.outline),
    emerging_arguments: list(parsed.emerging_arguments),
    unresolved_questions: list(parsed.unresolved_questions),
    gaps: list(parsed.gaps),
    knowledge_used: list(parsed.knowledge_used),
  };
}

export function storeSynthesis(db: DB, projectId: number, requestId: string, synthesis: {
  central_argument: string; title_options: string[]; reader_problem: string; outline: string[];
  emerging_arguments: string[]; personal_examples: string[]; unresolved_questions: string[]; gaps: string[]; knowledge_used: string[];
}) {
  const proposed: Record<PieceKey, string> = {
    central_argument: synthesis.central_argument,
    title: synthesis.title_options[0] || "",
    reader_problem: synthesis.reader_problem,
    outline: synthesis.outline.join("\n"),
    supports: [...synthesis.personal_examples].join("\n"),
    gaps: synthesis.gaps.join("\n"),
  };
  const previous = decisionsOf(db, projectId);
  const decisions: Decision[] = PIECE_KEYS.map((key) => {
    const prior = previous.find((item) => item.key === key);
    if (prior && prior.state !== "proposed") return { ...prior, proposed: proposed[key] };
    return { key, state: "proposed", proposed: proposed[key], founder: "", challenge: "" };
  });
  const emerging = {
    arguments: synthesis.emerging_arguments,
    examples: synthesis.personal_examples,
    unresolved: synthesis.unresolved_questions,
    titles: synthesis.title_options,
  };
  const row = projectRow(db, projectId);
  const resources = json<string[]>(row?.resource_insights || "[]", []);
  for (const item of resourceItems(synthesis.emerging_arguments)) {
    if (!resources.includes(item)) resources.push(item);
  }
  const stamp = istStamp();
  db.prepare(`UPDATE article_projects SET synthesis_json=?, emerging_json=?, decisions_json=?, knowledge_refs=?, resource_insights=?, updated_at=? WHERE id=?`).run(
    JSON.stringify(synthesis), JSON.stringify(emerging), JSON.stringify(decisions),
    JSON.stringify([...new Set([...json<string[]>(row?.knowledge_refs || "[]", []), ...synthesis.knowledge_used])]),
    JSON.stringify(resources),
    stamp, projectId,
  );
  run(db, `INSERT INTO article_versions(project_id,source_type,request_id,title,body,meta_json,created_at)
    VALUES(?, 'ai_summary', ?, ?, ?, ?, ?)`, [projectId, requestId, proposed.title, synthesis.central_argument, JSON.stringify(synthesis), stamp]);
}

export function addArticleVersion(db: DB, projectId: number, sourceType: string, requestId: string, title: string, body: string, parentId = 0, select = true) {
  const gaps = gapPlaceholders(body);
  const id = run(db, `INSERT INTO article_versions(project_id,source_type,parent_id,request_id,title,body,meta_json,created_at)
    VALUES(?,?,?,?,?,?,?,?)`, [projectId, sourceType, parentId, requestId, title, body, JSON.stringify(gaps.length ? { gap_warnings: gaps } : {}), istStamp()]);
  if (select) db.prepare("UPDATE article_projects SET current_version_id=?, updated_at=? WHERE id=?").run(id, istStamp(), projectId);
  else touch(db, projectId);
  return id;
}

export function saveWorkingDraft(db: DB, projectId: number, fromVersionId: number, text: string, base: string) {
  const from = get(db, "SELECT * FROM article_versions WHERE id=? AND project_id=?", [fromVersionId, projectId]);
  if (!from) return { ok: false as const, conflict: false };
  const child = str(from.source_type) === "founder_edited_draft" ? from : get(db, "SELECT * FROM article_versions WHERE project_id=? AND parent_id=? AND source_type='founder_edited_draft' ORDER BY id DESC LIMIT 1", [projectId, fromVersionId]);
  if (child) {
    if (str(child.body) !== base) return { ok: false as const, conflict: true, text: str(child.body) };
    db.prepare("UPDATE article_versions SET body=? WHERE id=?").run(text, Number(child.id));
    db.prepare("UPDATE article_projects SET current_version_id=?, updated_at=? WHERE id=? AND approved_version_id=0").run(Number(child.id), istStamp(), projectId);
    return { ok: true as const, id: Number(child.id) };
  }
  if (str(from.body) !== base && base !== "") return { ok: false as const, conflict: true, text: str(from.body) };
  const id = addArticleVersion(db, projectId, "founder_edited_draft", str(from.request_id), str(from.title), text, fromVersionId);
  return { ok: true as const, id };
}

export function chooseArticleVersion(db: DB, projectId: number, versionId: number) {
  const row = get(db, "SELECT id FROM article_versions WHERE id=? AND project_id=? AND source_type!='ai_summary'", [versionId, projectId]);
  if (!row) return false;
  db.prepare("UPDATE article_projects SET current_version_id=?, updated_at=? WHERE id=? AND approved_version_id=0").run(versionId, istStamp(), projectId);
  return true;
}

export function approveArticle(db: DB, projectId: number, versionId: number) {
  const version = get(db, "SELECT * FROM article_versions WHERE id=? AND project_id=? AND source_type IN ('ai_draft','founder_edited_draft')", [versionId, projectId]);
  const project = projectRow(db, projectId);
  if (!version || !project || project.status === "posted") return false;
  const parentId = Number(version.parent_id) || (str(version.source_type) === "ai_draft" ? Number(version.id) : 0);
  const parent = parentId && parentId !== Number(version.id) ? get(db, "SELECT body, request_id FROM article_versions WHERE id=?", [parentId]) : version;
  const before = str(parent?.body);
  const after = str(version.body);
  if (before !== after) recordArticleCorrection(db, projectId, str(version.request_id), before, after, "saved");
  recordArticleCorrection(db, projectId, str(version.request_id), after, after, "approved");
  db.prepare("UPDATE article_projects SET status='approved', approved_version_id=?, current_version_id=?, updated_at=? WHERE id=?")
    .run(versionId, versionId, istStamp(), projectId);
  recordArticleKnowledge(db, projectId);
  return true;
}

export function storeSupport(db: DB, projectId: number, versionId: number, requestId: string, script: string, cues: unknown, caption: string, posts: unknown) {
  const stamp = istStamp();
  const edited = JSON.stringify({ script, caption, posts, cues });
  db.prepare(`INSERT INTO article_support(project_id,version_id,request_id,script,cues_json,x_caption,posts_json,edited_json,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(project_id) DO UPDATE SET version_id=excluded.version_id, request_id=excluded.request_id, script=excluded.script,
      cues_json=excluded.cues_json, x_caption=excluded.x_caption, posts_json=excluded.posts_json, edited_json=excluded.edited_json, updated_at=excluded.updated_at`)
    .run(projectId, versionId, requestId, script, JSON.stringify(cues), caption, JSON.stringify(posts), edited, stamp, stamp);
}

export function saveSupportEdits(db: DB, projectId: number, edits: { script: string; caption: string; posts: { angle: string; text: string }[]; cues: string }) {
  const row = get(db, "SELECT id FROM article_support WHERE project_id=?", [projectId]);
  if (!row) return false;
  db.prepare("UPDATE article_support SET edited_json=?, updated_at=? WHERE project_id=?").run(JSON.stringify(edits), istStamp(), projectId);
  return true;
}

export function versionsOf(db: DB, projectId: number) {
  return all(db, "SELECT * FROM article_versions WHERE project_id=? ORDER BY id", [projectId]).map((row) => ({
    id: Number(row.id), sourceType: str(row.source_type), parentId: Number(row.parent_id), requestId: str(row.request_id),
    title: str(row.title), body: str(row.body), createdAt: str(row.created_at),
  }));
}

function supportView(db: DB, projectId: number): ArticleSupportView | null {
  const row = get(db, "SELECT * FROM article_support WHERE project_id=?", [projectId]);
  if (!row) return null;
  const edited = json<{ script?: string; caption?: string; posts?: { angle: string; text: string }[]; cues?: string }>(str(row.edited_json), {});
  const posts = Array.isArray(edited.posts) ? edited.posts : json<{ angle: string; text: string }[]>(str(row.posts_json), []);
  const cues = typeof edited.cues === "string" ? edited.cues : json<{ at: string; show: string }[]>(str(row.cues_json), []).map((cue) => `${cue.at}: ${cue.show}`).join("\n");
  return {
    versionId: Number(row.version_id),
    script: edited.script ?? str(row.script),
    caption: edited.caption ?? str(row.x_caption),
    posts,
    cues,
  };
}

function pendingView(request: StoredRequest | null): ArticlePendingView | null {
  if (!request || !OPEN_ARTICLE_STATUSES.includes(request.status)) return null;
  return {
    requestId: request.requestId, purpose: request.purpose, status: request.status,
    label: articleStatusLabel(request.status, request.errorDetail), error: request.errorDetail,
  };
}

function suggestionsFrom(db: DB, projectId: number) {
  const row = get(db, "SELECT result_json FROM article_requests WHERE project_id=? AND purpose='topic_suggestions' AND status='completed' ORDER BY id DESC LIMIT 1", [projectId]);
  const parsed = json<{ topics?: { title: string; why: string }[] }>(str(row?.result_json), {});
  return Array.isArray(parsed.topics) ? parsed.topics : [];
}

function sourcePostOf(db: DB, postId: string): ArticleView["sourcePost"] {
  if (!/^\d+$/.test(postId)) return null;
  const text = str(get(db, "SELECT text FROM content_posts WHERE id=?", [postId])?.text);
  return { id: postId, text, url: `https://x.com/VaibhavCreates/status/${postId}` };
}

export function articleView(db: DB, id: number): ArticleView | null {
  const row = projectRow(db, id);
  if (!row) return null;
  const turns = turnsOf(db, id);
  const answered = answeredCount(db, id);
  const versions = versionsOf(db, id).filter((version) => version.sourceType !== "ai_summary");
  const pending = pendingView(openArticleRequest(db, id));
  const pieces: ArticlePieceView[] = decisionsOf(db, id).filter((item) => item.proposed || item.founder).map((item) => ({
    key: item.key, label: PIECE_LABELS[item.key], proposed: item.proposed, state: item.state, founder: item.founder, challenge: item.challenge,
  }));
  const approvedBody = versions.find((version) => version.id === row.approved_version_id)?.body || "";
  const sent = approvedBody ? get(db, "SELECT status, url FROM content_sends WHERE text=? ORDER BY id DESC LIMIT 1", [approvedBody.trim()]) : undefined;
  const central = pieces.find((piece) => piece.key === "central_argument")?.proposed || "";
  const outline = pieces.find((piece) => piece.key === "outline")?.proposed || "";
  const synthesis = json<{ emerging_arguments?: string[] }>(row.synthesis_json, {});
  const resources = json<string[]>(row.resource_insights || "[]", []);
  for (const item of resourceItems(Array.isArray(synthesis.emerging_arguments) ? synthesis.emerging_arguments : [])) {
    if (!resources.includes(item)) resources.push(item);
  }
  const gapWarnings = [...new Set(versions.flatMap((version) => gapPlaceholders(version.body)))];
  return {
    id: row.id, topic: row.topic, topicWhy: row.topic_why, status: row.status, preparationDate: row.preparation_date,
    intendedDate: row.intended_date, instructions: row.custom_instructions, notes: row.notes, answered,
    checkpoint: row.batch_checkpoint, showBatch: !pending && row.status === "preparing" && answered - row.batch_checkpoint >= 5,
    writerNote: row.writer_note, turns: turns.map((turn) => ({ id: turn.id, sourceType: turn.sourceType as ArticleView["turns"][number]["sourceType"], text: turn.text, skipped: turn.skipped })),
    suggestions: suggestionsFrom(db, id), pending, pieces, versions: versions.map((version) => ({ id: version.id, sourceType: version.sourceType, title: version.title, body: version.body, createdAt: version.createdAt })),
    currentVersionId: row.current_version_id, approvedVersionId: row.approved_version_id, support: supportView(db, id),
    sendStatus: str(sent?.status) === "confirmed" ? "confirmed" : sent ? "waiting" : "",
    sendUrl: /^https:\/\/x\.com\/VaibhavCreates\/status\/\d+$/.test(str(sent?.url)) ? str(sent?.url) : "",
    educationId: Number(row.education_id || 0), feedback: str(row.audience_feedback),
    proposedInsights: articleKnowledge(db, id)?.key_insights.filter((item) => item.source === "ai_proposed").map((item) => item.text) || [],
    sourcePost: sourcePostOf(db, str(row.source_post_id)),
    synthesisReady: Boolean(row.synthesis_json.trim()),
    method: methodLine(central),
    outlineMoves: outlineMoves(outline),
    resources,
    gapWarnings,
    jobProgress: jobProgress(db, id),
  };
}

function jobProgress(db: DB, projectId: number): ArticlePendingView | null {
  const open = pendingView(openArticleRequest(db, projectId));
  if (open) return open;
  const latest = requestFrom(get(db, "SELECT * FROM article_requests WHERE project_id=? ORDER BY id DESC LIMIT 1", [projectId]));
  if (!latest || latest.status !== "timed_out") return null;
  return {
    requestId: latest.requestId, purpose: latest.purpose, status: latest.status,
    label: articleStatusLabel(latest.status, latest.errorDetail), error: latest.errorDetail,
  };
}

function resume(db: DB, row: ProjectRow): ArticleResume {
  return {
    id: row.id, topic: row.topic, status: row.status, answered: answeredCount(db, row.id), intendedDate: row.intended_date,
    synthesisReady: Boolean(str(row.synthesis_json).trim()),
  };
}

export function articlesReadyToWrite(items: ArticleResume[]) {
  return items.filter((item) => item.status === "ready" && item.synthesisReady);
}

export function morningArticle(db: DB, today = istDate()): ArticleResume | null {
  const row = get(db, "SELECT * FROM article_projects WHERE status='ready' AND intended_date<=? ORDER BY intended_date, id LIMIT 1", [today]) as ProjectRow | undefined;
  return row ? resume(db, row) : null;
}

export function openArticles(db: DB): ArticleResume[] {
  return (all(db, "SELECT * FROM article_projects WHERE status IN ('preparing','developing','ready') ORDER BY intended_date, id") as ProjectRow[]).map((row) => resume(db, row));
}

export function searchArticles(db: DB, query: string) {
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const projects = all(db, "SELECT * FROM article_projects ORDER BY updated_at DESC, id DESC") as ProjectRow[];
  const matches = projects.flatMap((project) => {
    const answers = turnsOf(db, project.id).filter((turn) => turn.sourceType === "founder_answer").map((turn) => turn.text).join("\n");
    const finals = versionsOf(db, project.id).map((version) => version.body).join("\n");
    const hay = [project.topic, project.topic_why, project.status, project.intended_date, answers, finals].join("\n").toLowerCase();
    if (!terms.every((term) => hay.includes(term))) return [];
    return [{ ...resume(db, project), preview: (project.topic || "Untitled project") }];
  });
  return { total: matches.length, items: matches.slice(0, 20) };
}

export function projectTopic(db: DB, id: number) {
  const row = projectRow(db, id);
  return row ? { id: row.id, topic: row.topic, status: row.status, approvedVersionId: row.approved_version_id, currentVersionId: row.current_version_id, instructions: row.custom_instructions, notes: row.notes, educationId: Number(row.education_id || 0) } : null;
}

export type SourcedText = { text: string; source: "founder_approved" | "ai_proposed" };
export type ArticleKnowledge = {
  full_text: string;
  central_argument: SourcedText;
  key_insights: SourcedText[];
  personal_experiences: SourcedText[];
  supporting_sources: string[];
  reader_problem: SourcedText;
  practical_implications: SourcedText[];
  education_id: number;
  publication_status: "approved" | "waiting" | "confirmed";
  publication_url: string;
  audience_feedback: string;
};

const sourced = (text: string, source: SourcedText["source"]): SourcedText => ({ text, source });

export function articleKnowledge(db: DB, id: number): ArticleKnowledge | null {
  const row = projectRow(db, id);
  if (!row || !str(row.knowledge_json)) return null;
  const parsed = json<ArticleKnowledge>(row.knowledge_json, null as unknown as ArticleKnowledge);
  if (!parsed || typeof parsed !== "object") return null;
  const publication = publicationOf(db, row);
  return { ...parsed, education_id: Number(row.education_id || 0), audience_feedback: str(row.audience_feedback), ...publication };
}

function publicationOf(db: DB, row: ProjectRow): Pick<ArticleKnowledge, "publication_status" | "publication_url"> {
  const approved = versionsOf(db, row.id).find((version) => version.id === row.approved_version_id);
  const sent = approved ? get(db, "SELECT status, url FROM content_sends WHERE text=? ORDER BY id DESC LIMIT 1", [approved.body.trim()]) : undefined;
  const url = /^https:\/\/x\.com\/VaibhavCreates\/status\/\d+$/.test(str(sent?.url)) ? str(sent?.url) : "";
  if (str(sent?.status) === "confirmed") return { publication_status: "confirmed", publication_url: url };
  if (row.status === "posted" || sent) return { publication_status: "waiting", publication_url: url };
  return { publication_status: "approved", publication_url: "" };
}

export function recordArticleKnowledge(db: DB, id: number) {
  const row = projectRow(db, id);
  if (!row || !row.approved_version_id) return;
  const version = versionsOf(db, id).find((item) => item.id === row.approved_version_id);
  if (!version) return;
  const decisions = decisionsOf(db, id);
  const pick = (key: PieceKey): SourcedText => {
    const item = decisions.find((decision) => decision.key === key);
    if (!item || !item.proposed && !item.founder) return sourced("", "ai_proposed");
    if (item.state === "accepted" || item.state === "edited") return sourced(item.founder || item.proposed, "founder_approved");
    return sourced(item.proposed, "ai_proposed");
  };
  const lines = (value: SourcedText) => value.text.split("\n").map((line) => line.trim()).filter(Boolean).map((text) => sourced(text, value.source));
  const previous = articleKnowledge(db, id);
  const publication = publicationOf(db, row);
  const next: ArticleKnowledge = {
    full_text: version.body,
    central_argument: previous?.central_argument.source === "founder_approved" && previous.central_argument.text ? previous.central_argument : pick("central_argument"),
    reader_problem: previous?.reader_problem.source === "founder_approved" && previous.reader_problem.text ? previous.reader_problem : pick("reader_problem"),
    personal_experiences: previous?.personal_experiences.length ? previous.personal_experiences : lines(pick("supports")),
    practical_implications: previous?.practical_implications || [],
    key_insights: previous?.key_insights || [],
    supporting_sources: json<string[]>(row.knowledge_refs, []),
    education_id: Number(row.education_id || 0),
    audience_feedback: str(row.audience_feedback),
    ...publication,
  };
  db.prepare("UPDATE article_projects SET knowledge_json=? WHERE id=?").run(JSON.stringify(next), id);
}

export function mergeArticleKnowledge(db: DB, id: number, extract: { central_argument?: string; reader_problem?: string; key_insights?: string[]; personal_experiences?: string[]; practical_implications?: string[] }) {
  if (!articleKnowledge(db, id)) recordArticleKnowledge(db, id);
  const current = articleKnowledge(db, id);
  if (!current) return;
  const fill = (field: SourcedText, proposed = ""): SourcedText => field.source === "founder_approved" && field.text.trim() || !proposed.trim() ? field : sourced(proposed.trim(), "ai_proposed");
  const add = (existing: SourcedText[], proposed: string[] = []) => {
    const seen = new Set(existing.map((item) => item.text));
    return [...existing, ...proposed.map((item) => item.trim()).filter((item) => item && !seen.has(item)).map((text) => sourced(text, "ai_proposed" as const))];
  };
  const next: ArticleKnowledge = {
    ...current,
    central_argument: fill(current.central_argument, extract.central_argument),
    reader_problem: fill(current.reader_problem, extract.reader_problem),
    key_insights: add(current.key_insights, extract.key_insights),
    personal_experiences: add(current.personal_experiences, extract.personal_experiences),
    practical_implications: add(current.practical_implications, extract.practical_implications),
  };
  db.prepare("UPDATE article_projects SET knowledge_json=? WHERE id=?").run(JSON.stringify(next), id);
}

export function confirmArticleKnowledge(db: DB, id: number) {
  const current = articleKnowledge(db, id);
  if (!current) return false;
  const confirm = (item: SourcedText): SourcedText => item.text.trim() ? { ...item, source: "founder_approved" } : item;
  const next: ArticleKnowledge = {
    ...current,
    central_argument: confirm(current.central_argument),
    reader_problem: confirm(current.reader_problem),
    key_insights: current.key_insights.map(confirm),
    personal_experiences: current.personal_experiences.map(confirm),
    practical_implications: current.practical_implications.map(confirm),
  };
  db.prepare("UPDATE article_projects SET knowledge_json=? WHERE id=?").run(JSON.stringify(next), id);
  return true;
}

export function setArticleFeedback(db: DB, id: number, feedback: string) {
  db.prepare("UPDATE article_projects SET audience_feedback=?, updated_at=? WHERE id=?").run(feedback, istStamp(), id);
  const current = articleKnowledge(db, id);
  if (current) db.prepare("UPDATE article_projects SET knowledge_json=? WHERE id=?").run(JSON.stringify({ ...current, audience_feedback: feedback }), id);
}

export function setArticleEducation(db: DB, articleId: number, educationId: number) {
  if (educationId && !get(db, "SELECT id FROM education_projects WHERE id=?", [educationId])) return false;
  db.prepare("UPDATE article_projects SET education_id=?, updated_at=? WHERE id=?").run(educationId, istStamp(), articleId);
  const current = articleKnowledge(db, articleId);
  if (current) db.prepare("UPDATE article_projects SET knowledge_json=? WHERE id=?").run(JSON.stringify({ ...current, education_id: educationId }), articleId);
  return true;
}

export type EducationInput = {
  title: string; reader: string; readerProblem: string; transformation: string; asset: string; areas: string; gaps: string;
  status: string; active: boolean;
};

const EDUCATION_STATUSES = ["exploring", "paused", "ready"];

export function listEducation(db: DB) {
  return all(db, "SELECT * FROM education_projects ORDER BY active DESC, updated_at DESC, id DESC").map(educationFrom);
}

export function activeEducation(db: DB) {
  const row = get(db, "SELECT * FROM education_projects WHERE active=1 ORDER BY id DESC LIMIT 1");
  return row ? educationFrom(row) : null;
}

function educationFrom(row: Record<string, unknown>) {
  return {
    id: Number(row.id), title: str(row.title), reader: str(row.reader), readerProblem: str(row.reader_problem),
    transformation: str(row.transformation), asset: str(row.asset), areas: str(row.areas), gaps: str(row.gaps),
    status: str(row.status), active: Number(row.active) === 1, synthesis: str(row.synthesis_json), note: str(row.writer_note),
    updatedAt: str(row.updated_at),
  };
}

export function saveEducation(db: DB, id: number, input: EducationInput) {
  const title = input.title.trim();
  if (!title) return 0;
  const status = EDUCATION_STATUSES.includes(input.status) ? input.status : "exploring";
  const stamp = istStamp();
  const next = { title, reader: input.reader, readerProblem: input.readerProblem, transformation: input.transformation, asset: input.asset, areas: input.areas, gaps: input.gaps, status, active: input.active };
  db.exec("BEGIN IMMEDIATE");
  try {
    if (input.active) db.prepare("UPDATE education_projects SET active=0").run();
    if (!id) {
      id = run(db, `INSERT INTO education_projects(title,reader,reader_problem,transformation,asset,areas,gaps,status,active,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?)`, [title, input.reader, input.readerProblem, input.transformation, input.asset, input.areas, input.gaps, status, input.active ? 1 : 0, stamp, stamp]);
    } else {
      const before = educationFrom(get(db, "SELECT * FROM education_projects WHERE id=?", [id]) || {});
      if (!before.id) { db.exec("ROLLBACK"); return 0; }
      const changed: Record<string, string> = {};
      const prior: Record<string, string> = {};
      for (const key of Object.keys(next) as (keyof typeof next)[]) {
        if (String(before[key as keyof typeof before] ?? "") !== String(next[key])) {
          prior[key] = String(before[key as keyof typeof before] ?? "");
          changed[key] = String(next[key]);
        }
      }
      db.prepare(`UPDATE education_projects SET title=?, reader=?, reader_problem=?, transformation=?, asset=?, areas=?, gaps=?, status=?, active=?, updated_at=? WHERE id=?`)
        .run(title, input.reader, input.readerProblem, input.transformation, input.asset, input.areas, input.gaps, status, input.active ? 1 : 0, stamp, id);
      if (Object.keys(changed).length) {
        run(db, "INSERT INTO education_history(project_id,before_json,after_json,created_at) VALUES(?,?,?,?)", [id, JSON.stringify(prior), JSON.stringify(changed), stamp]);
        db.prepare(`DELETE FROM education_history WHERE project_id=? AND id NOT IN (SELECT id FROM education_history WHERE project_id=? ORDER BY id DESC LIMIT 30)`).run(id, id);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return id;
}

export function educationHistory(db: DB, id: number) {
  return all(db, "SELECT id, before_json, after_json, created_at FROM education_history WHERE project_id=? ORDER BY id DESC LIMIT 30", [id]).map((row) => ({
    id: Number(row.id), before: str(row.before_json), after: str(row.after_json), at: str(row.created_at),
  }));
}

export function educationArticles(db: DB, id: number) {
  return all(db, "SELECT id, topic, status FROM article_projects WHERE education_id=? ORDER BY id", [id]).map((row) => ({
    id: Number(row.id), topic: str(row.topic), status: str(row.status),
  }));
}

export function postedEducationCount(db: DB, id: number) {
  return Number(get(db, "SELECT COUNT(*) AS n FROM article_projects WHERE education_id=? AND status='posted'", [id])?.n || 0);
}

export function educationPrompt(posted: number) {
  if (posted >= 15) return "Asset readiness review available (about 15 articles).";
  if (posted >= 7) return "Synthesis review available · Next: asset readiness at about 15 articles.";
  return "Next: synthesis at about 7 articles.";
}

export function setEducationNote(db: DB, id: number, note: string) {
  db.prepare("UPDATE education_projects SET writer_note=? WHERE id=?").run(note, id);
}

export function saveEducationSynthesis(db: DB, id: number, synthesis: unknown) {
  db.prepare("UPDATE education_projects SET synthesis_json=?, writer_note='', updated_at=? WHERE id=?").run(JSON.stringify(synthesis), istStamp(), id);
}

export function openEducationRequest(db: DB, id: number) {
  const marks = OPEN_ARTICLE_STATUSES.map(() => "?").join(",");
  return requestFrom(get(db, `SELECT * FROM article_requests WHERE education_id=? AND purpose='project_synthesis' AND status IN (${marks}) ORDER BY id DESC LIMIT 1`, [id, ...OPEN_ARTICLE_STATUSES]));
}
