import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  addDays,
  isPersonStatus,
  localISODate,
  isVbAccount,
  normalizeHandle,
  parseKeywords,
  profileUrlFor,
  suggestIdea,
} from "./text";
import { purgeVbSelf, resetPeopleV2 } from "./people-reset";
import { ensureContent } from "./content";
import { ensurePersonalPosts } from "./personal-posts";
import { ensurePublishedPerformance } from "./published-performance";
import { seedConnieTaste } from "./taste";
import { ensureDiscovery } from "./discovery";
import type { Conversation, Interaction, Person, PersonStatus, PostIdea, Profile, RankedPost } from "./types";

export type DB = DatabaseSync;

type SqlRow = Record<string, SQLInputValue | bigint | undefined>;

const globalForDb = globalThis as unknown as { accDb?: DB; accDbPath?: string };

export function getDb(): DB {
  const file = process.env.ACC_DB_PATH?.trim() || path.join(process.cwd(), "data", "acc.sqlite");
  if (globalForDb.accDb && globalForDb.accDbPath === file) return globalForDb.accDb;
  if (globalForDb.accDb) globalForDb.accDb.close();
  globalForDb.accDb = openDatabase(file);
  globalForDb.accDbPath = file;
  return globalForDb.accDb;
}

export function openDatabase(file: string): DB {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 3000");
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  migrate(db);
  return db;
}

function migrate(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      who_help TEXT NOT NULL DEFAULT '',
      problem TEXT NOT NULL DEFAULT '',
      keywords TEXT NOT NULL DEFAULT '',
      voice TEXT NOT NULL DEFAULT '',
      examples TEXT NOT NULL DEFAULT '',
      updated_at TEXT
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY,
      source TEXT NOT NULL,
      external_id TEXT NOT NULL UNIQUE,
      author_name TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      text TEXT NOT NULL,
      url TEXT NOT NULL,
      why TEXT NOT NULL DEFAULT '',
      score REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'new',
      reply_text TEXT,
      reply_options TEXT,
      discovered_at TEXT NOT NULL,
      replied_at TEXT
    );

    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      handle TEXT NOT NULL UNIQUE,
      profile_url TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new',
      next_follow_up TEXT,
      dm_draft TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interactions (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL REFERENCES people(id) ON DELETE CASCADE,
      conversation_id INTEGER REFERENCES conversations(id),
      kind TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS post_ideas (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      draft TEXT,
      status TEXT NOT NULL DEFAULT 'idea',
      published_url TEXT,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_status ON conversations(status, score DESC);
    CREATE INDEX IF NOT EXISTS idx_people_follow ON people(next_follow_up);
    CREATE INDEX IF NOT EXISTS idx_interactions_person ON interactions(person_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS visits (
      day TEXT PRIMARY KEY,
      opened_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_logs (
      day TEXT PRIMARY KEY,
      transcript TEXT NOT NULL DEFAULT '',
      greeting TEXT NOT NULL DEFAULT '',
      plans TEXT NOT NULL DEFAULT '',
      decisions TEXT NOT NULL DEFAULT '',
      wins TEXT NOT NULL DEFAULT '',
      misses TEXT NOT NULL DEFAULT '',
      topics TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '',
      learned TEXT NOT NULL DEFAULT '',
      acknowledgement TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY,
      role TEXT NOT NULL,
      body TEXT NOT NULL,
      sources TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_pages (
      id INTEGER PRIMARY KEY,
      notion_id TEXT UNIQUE,
      title TEXT NOT NULL,
      url TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'note',
      body TEXT NOT NULL DEFAULT '',
      synced_at TEXT
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS post_slots (
      id INTEGER PRIMARY KEY,
      day TEXT NOT NULL,
      slot TEXT NOT NULL,
      notion_page_id TEXT,
      idea TEXT NOT NULL DEFAULT '',
      draft TEXT NOT NULL DEFAULT '',
      final_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'empty',
      published_url TEXT,
      impressions INTEGER,
      likes INTEGER,
      replies INTEGER,
      reposts INTEGER,
      metrics_at TEXT,
      opened_at TEXT,
      UNIQUE(day, slot)
    );

    CREATE TABLE IF NOT EXISTS voice_edits (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL,
      source_id INTEGER,
      draft TEXT NOT NULL,
      final_text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS inbox (
      id INTEGER PRIMARY KEY,
      external_id TEXT NOT NULL UNIQUE,
      author_name TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      text TEXT NOT NULL,
      url TEXT NOT NULL,
      in_reply_to TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      reply_draft TEXT,
      reply_final TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS focus_items (
      id INTEGER PRIMARY KEY,
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      href TEXT NOT NULL,
      ref_key TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      UNIQUE(day, ref_key)
    );

    CREATE TABLE IF NOT EXISTS x_usage (
      month TEXT PRIMARY KEY,
      calls INTEGER NOT NULL DEFAULT 0,
      cents INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS direction (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      name TEXT NOT NULL DEFAULT '',
      goals TEXT NOT NULL DEFAULT '',
      custom_goal TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '',
      influences TEXT NOT NULL DEFAULT '',
      duration INTEGER,
      pace TEXT NOT NULL DEFAULT '',
      past_posts TEXT NOT NULL DEFAULT '',
      step INTEGER NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      skipped INTEGER NOT NULL DEFAULT 0,
      reopened INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS stat_snapshots (
      day TEXT PRIMARY KEY,
      followers INTEGER,
      impressions INTEGER,
      replies_received INTEGER
    );
  `);
  ensureColumn(db, "people", "warm", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "people", "warm_reason", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "people", "about", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "people", "latest_post_id", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "people", "x_user_id", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "intent_opened_at", "TEXT");
  ensureColumn(db, "conversations", "avatar_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "posted_at", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "bio", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "reply_count", "INTEGER");
  ensureColumn(db, "conversations", "repost_count", "INTEGER");
  ensureColumn(db, "conversations", "like_count", "INTEGER");
  ensureColumn(db, "conversations", "view_count", "INTEGER");
  ensureColumn(db, "conversations", "about", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "suggested_reply", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "verdict", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "conversations", "sample", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "inbox", "about", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "inbox", "why", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "inbox", "original_text", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "inbox", "avatar_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "inbox", "relationship_note", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "inbox", "suggested_reply", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "inbox", "sample", "INTEGER NOT NULL DEFAULT 0");
  db.exec(`
    CREATE TABLE IF NOT EXISTS profile_cache (
      handle TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      recent_posts TEXT NOT NULL DEFAULT '',
      link_notes TEXT NOT NULL DEFAULT '',
      about TEXT NOT NULL DEFAULT '',
      fetched_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS read_days (
      day TEXT PRIMARY KEY,
      reads INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS trends (
      id INTEGER PRIMARY KEY,
      stage TEXT NOT NULL,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      sources TEXT NOT NULL,
      draft TEXT NOT NULL,
      slot TEXT NOT NULL,
      seeded INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS reply_log (
      id INTEGER PRIMARY KEY,
      post_url TEXT NOT NULL,
      author_handle TEXT NOT NULL,
      post_text TEXT NOT NULL,
      why_it_fits TEXT NOT NULL DEFAULT '',
      reply_text TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'drafted',
      entry_date TEXT NOT NULL,
      follow_up_date TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS candidates (
      id INTEGER PRIMARY KEY,
      handle TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      post_url TEXT NOT NULL DEFAULT '',
      post_text TEXT NOT NULL DEFAULT '',
      why TEXT NOT NULL DEFAULT '',
      posted_at TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'inbox',
      agree_reply TEXT NOT NULL DEFAULT '',
      nuance_reply TEXT NOT NULL DEFAULT '',
      perspective_reply TEXT NOT NULL DEFAULT '',
      resource_reply TEXT NOT NULL DEFAULT '',
      reply_url TEXT NOT NULL DEFAULT '',
      logged_reply TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cadence (
      person_id INTEGER PRIMARY KEY,
      status TEXT NOT NULL,
      stage TEXT NOT NULL,
      public_touches INTEGER NOT NULL DEFAULT 0,
      next_public_on TEXT NOT NULL DEFAULT '',
      engaged INTEGER NOT NULL DEFAULT 0,
      day1_due TEXT NOT NULL DEFAULT '',
      day1_sent_on TEXT NOT NULL DEFAULT '',
      day4_due TEXT NOT NULL DEFAULT '',
      day4_sent_on TEXT NOT NULL DEFAULT '',
      replied INTEGER NOT NULL DEFAULT 0,
      newsletter_topic INTEGER NOT NULL DEFAULT 0,
      context_what TEXT NOT NULL DEFAULT '',
      context_interests TEXT NOT NULL DEFAULT '',
      context_goals TEXT NOT NULL DEFAULT '',
      context_notes TEXT NOT NULL DEFAULT '',
      screenshot_path TEXT NOT NULL DEFAULT '',
      source_url TEXT NOT NULL DEFAULT '',
      follow_up_on TEXT NOT NULL DEFAULT '',
      agree_reply TEXT NOT NULL DEFAULT '',
      nuance_reply TEXT NOT NULL DEFAULT '',
      perspective_reply TEXT NOT NULL DEFAULT '',
      resource_reply TEXT NOT NULL DEFAULT '',
      last_reply_at TEXT NOT NULL DEFAULT '',
      original_stage TEXT NOT NULL DEFAULT '',
      source_links TEXT NOT NULL DEFAULT '',
      first_contact TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS cadence_assets (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      asset_type TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      dm_text TEXT NOT NULL DEFAULT '',
      writer_draft TEXT NOT NULL DEFAULT '',
      sent_on TEXT NOT NULL DEFAULT '',
      UNIQUE(person_id, day, asset_type)
    );

    CREATE TABLE IF NOT EXISTS cadence_notes (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cadence_exchanges (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      exchange_date TEXT NOT NULL DEFAULT '',
      side TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      UNIQUE(person_id, link, exchange_date, side)
    );

    CREATE TABLE IF NOT EXISTS screenshot_drafts (
      id INTEGER PRIMARY KEY,
      file_path TEXT NOT NULL,
      handle TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      post_text TEXT NOT NULL DEFAULT '',
      post_url TEXT NOT NULL DEFAULT '',
      ocr_text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cadence_drafts (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      reply_to_url TEXT NOT NULL DEFAULT '',
      reply_to_tweet_id TEXT NOT NULL DEFAULT '',
      drafted_at TEXT NOT NULL DEFAULT '',
      drafted_by TEXT NOT NULL DEFAULT '',
      used_on TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS handoffs (
      id INTEGER PRIMARY KEY,
      kind TEXT NOT NULL,
      instruction TEXT NOT NULL,
      button_label TEXT NOT NULL,
      open_url TEXT NOT NULL,
      resume_path TEXT NOT NULL,
      check_kind TEXT NOT NULL,
      context TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);
  ensureColumn(db, "cadence", "last_reply_at", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "original_stage", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "source_links", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "first_contact", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "feed_hash", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "feed_queue", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "queue_reason", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "feed_sort", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "feed_source", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "feed_post_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "feed_dm", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "dm_sent_on", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "followup_sent_on", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "dm_replied_on", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence", "sell_sent_on", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence_drafts", "intent_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence_drafts", "situation", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence_drafts", "style", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence_drafts", "slot", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "cadence_drafts", "origin", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence_drafts", "post_url", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "cadence_drafts", "active", "INTEGER NOT NULL DEFAULT 1");
  ensureColumn(db, "cadence_drafts", "meta", "TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS tap_events (
      event_id TEXT PRIMARY KEY,
      person_id INTEGER NOT NULL,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  ensureColumn(db, "tap_events", "tweet_id", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "tap_events", "handle", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "tap_events", "before_json", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "tap_events", "undoes_event_id", "TEXT NOT NULL DEFAULT ''");
  ensureExchangeSideUnique(db);
  ensureGrowthTables(db);
  ensureBrainTables(db);
  ensurePeopleV2(db);
}

function ensurePeopleV2(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS people_flow (
      person_id INTEGER PRIMARY KEY,
      queue TEXT NOT NULL,
      post_id TEXT NOT NULL,
      post_text TEXT NOT NULL,
      post_url TEXT NOT NULL,
      post_created_at TEXT NOT NULL,
      metrics_json TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      tries INTEGER NOT NULL DEFAULT 0,
      exchanges INTEGER NOT NULL DEFAULT 0,
      entered_on TEXT NOT NULL,
      last_reply_text TEXT NOT NULL DEFAULT '',
      last_reply_at TEXT NOT NULL DEFAULT '',
      try_marked_on TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS people_history (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      action TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS x_chats (
      conversation_id TEXT PRIMARY KEY,
      queue TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vb_sync_seen (
      post_id TEXT PRIMARY KEY
    );
    CREATE TABLE IF NOT EXISTS people_public_replies (
      post_id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL,
      handle TEXT NOT NULL,
      author_id TEXT NOT NULL,
      direction TEXT NOT NULL CHECK(direction IN ('sent','received')),
      body TEXT NOT NULL,
      url TEXT NOT NULL,
      at TEXT NOT NULL
    );
  `);
  ensureColumn(db, "people_flow", "followers", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "people_flow", "reply_url", "TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS taste_signals (
      id INTEGER PRIMARY KEY,
      signal TEXT NOT NULL,
      handle TEXT NOT NULL,
      author_id TEXT NOT NULL DEFAULT '',
      post_id TEXT NOT NULL DEFAULT '',
      post_text TEXT NOT NULL DEFAULT '',
      followers INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT '',
      suggestion TEXT NOT NULL DEFAULT '',
      final_text TEXT NOT NULL DEFAULT '',
      at TEXT NOT NULL
    );
  `);
  ensureColumn(db, "people_flow", "dm_started_at", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "taste_signals", "blocked", "INTEGER NOT NULL DEFAULT 0");
  ensureDiscovery(db);
  resetPeopleV2(db);
  purgeVbSelf(db);
  seedConnieTaste(db);
  ensureContent(db);
  ensurePersonalPosts(db);
  ensurePublishedPerformance(db);
}

function ensureBrainTables(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS dm_memory (
      person_id INTEGER PRIMARY KEY,
      said TEXT NOT NULL DEFAULT '',
      goals TEXT NOT NULL DEFAULT '',
      problems TEXT NOT NULL DEFAULT '',
      promises TEXT NOT NULL DEFAULT '',
      excitement TEXT NOT NULL DEFAULT '',
      value_given TEXT NOT NULL DEFAULT '',
      asks TEXT NOT NULL DEFAULT '',
      responses TEXT NOT NULL DEFAULT '',
      newsletter_attribution TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS dm_ratings (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      rating TEXT NOT NULL,
      text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dm_snooze (
      person_id INTEGER PRIMARY KEY,
      until_day TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS public_return (
      person_id INTEGER PRIMARY KEY,
      tweet_id TEXT NOT NULL DEFAULT '',
      post_url TEXT NOT NULL DEFAULT '',
      post_text TEXT NOT NULL DEFAULT '',
      surfaced_at TEXT NOT NULL DEFAULT '',
      waiting_next INTEGER NOT NULL DEFAULT 0,
      draft_id INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS keep_engaging (
      person_id INTEGER PRIMARY KEY,
      why TEXT NOT NULL DEFAULT '',
      interests TEXT NOT NULL DEFAULT '',
      last_engaged_on TEXT NOT NULL DEFAULT '',
      remind_days INTEGER NOT NULL DEFAULT 0,
      added_on TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS network_picks (
      day TEXT NOT NULL,
      position INTEGER NOT NULL,
      user_id TEXT NOT NULL DEFAULT '',
      username TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (day, position)
    );
    CREATE TABLE IF NOT EXISTS network_actions (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '',
      day TEXT NOT NULL,
      action TEXT NOT NULL,
      source_post_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS network_requests (
      kind TEXT NOT NULL,
      day TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      PRIMARY KEY (kind, day)
    );
    CREATE TABLE IF NOT EXISTS comment_done (
      comment_id TEXT PRIMARY KEY,
      done_on TEXT NOT NULL
    );
  `);
}

function ensureGrowthTables(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS growth_assets (
      id TEXT PRIMARY KEY,
      playbook TEXT NOT NULL,
      name TEXT NOT NULL,
      effort TEXT NOT NULL DEFAULT '',
      decision TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS growth_snapshots (
      id INTEGER PRIMARY KEY,
      taken_on TEXT NOT NULL,
      source TEXT NOT NULL,
      active_subscribers INTEGER,
      new_7d INTEGER,
      churned_7d INTEGER,
      net_7d INTEGER,
      open_rate REAL,
      click_rate REAL,
      acquisition_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS growth_subscribers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      utm_source TEXT NOT NULL DEFAULT '',
      utm_medium TEXT NOT NULL DEFAULT '',
      utm_campaign TEXT NOT NULL DEFAULT '',
      utm_content TEXT NOT NULL DEFAULT '',
      referring_site TEXT NOT NULL DEFAULT '',
      opens INTEGER,
      clicks INTEGER,
      stats_known INTEGER NOT NULL DEFAULT 0,
      fetched_at TEXT NOT NULL
    );
  `);
}

function ensureExchangeSideUnique(db: DB): void {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'cadence_exchanges'").get() as { sql?: string } | undefined;
  const sql = String(row?.sql || "");
  if (!sql || sql.includes("exchange_date, side")) return;
  db.exec(`
    CREATE TABLE cadence_exchanges_v2 (
      id INTEGER PRIMARY KEY,
      person_id INTEGER NOT NULL,
      exchange_date TEXT NOT NULL DEFAULT '',
      side TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      UNIQUE(person_id, link, exchange_date, side)
    );
    INSERT INTO cadence_exchanges_v2 (id, person_id, exchange_date, side, kind, link, note)
      SELECT id, person_id, exchange_date, side, kind, link, note FROM cadence_exchanges;
    DROP TABLE cadence_exchanges;
    ALTER TABLE cadence_exchanges_v2 RENAME TO cadence_exchanges;
  `);
}

function ensureColumn(db: DB, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (!cols.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function transaction<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // The original error is the one that matters.
    }
    throw error;
  }
}

export function getProfile(db: DB): Profile {
  const row = one(db, "SELECT * FROM profile WHERE id = 1");
  if (!row) {
    return { whoHelp: "", problem: "", keywords: [], voice: "", examples: "", updatedAt: null };
  }
  return {
    whoHelp: text(row.who_help),
    problem: text(row.problem),
    keywords: text(row.keywords).split("\n").filter(Boolean),
    voice: text(row.voice),
    examples: text(row.examples),
    updatedAt: text(row.updated_at) || null,
  };
}

export function saveProfile(
  db: DB,
  input: { whoHelp: string; problem: string; keywords: string; voice: string; examples: string },
  now = new Date(),
): Profile {
  const whoHelp = limit(input.whoHelp, 1000, "Who you help");
  const problem = limit(input.problem, 1000, "The problem");
  const voice = limit(input.voice, 2000, "Voice");
  const examples = limit(input.examples, 5000, "Example posts");
  const keywordsRaw = limit(input.keywords, 500, "Keywords");
  const keywords = parseKeywords(keywordsRaw).join("\n");
  const stamp = now.toISOString();
  run(
    db,
    `INSERT INTO profile (id, who_help, problem, keywords, voice, examples, updated_at)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       who_help = excluded.who_help,
       problem = excluded.problem,
       keywords = excluded.keywords,
       voice = excluded.voice,
       examples = excluded.examples,
       updated_at = excluded.updated_at`,
    [whoHelp, problem, keywords, voice, examples, stamp],
  );
  return getProfile(db);
}

export function listConversations(db: DB, status?: "new" | "replied"): Conversation[] {
  const sql = status
    ? "SELECT * FROM conversations WHERE status = ? ORDER BY score DESC, discovered_at DESC"
    : "SELECT * FROM conversations WHERE status != 'dismissed' ORDER BY discovered_at DESC";
  return rows(db, sql, status ? [status] : []).map(conversationFrom);
}

export function getConversation(db: DB, id: number): Conversation | null {
  const row = one(db, "SELECT * FROM conversations WHERE id = ?", [id]);
  return row ? conversationFrom(row) : null;
}

export function saveDiscovered(db: DB, posts: RankedPost[], source: "x" | "manual", now = new Date()): Conversation[] {
  const saved: Conversation[] = [];
  transaction(db, () => {
    for (const post of posts) {
      const conversation = insertConversation(db, post, source, now);
      if (conversation) saved.push(conversation);
    }
  });
  return saved;
}

function insertConversation(db: DB, post: RankedPost, source: "x" | "manual", now: Date): Conversation | null {
  const stamp = now.toISOString();
  try {
    const info = run(
      db,
      `INSERT INTO conversations (
        source, external_id, author_name, author_handle, text, url, why, score, status, discovered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`,
      [
        source,
        post.externalId,
        post.authorName.slice(0, 80),
        post.authorHandle,
        post.text,
        post.url,
        post.why,
        post.score,
        stamp,
      ],
    );
    run(db, "INSERT INTO post_ideas (conversation_id, title, status, created_at) VALUES (?, ?, 'idea', ?)", [
      info.lastInsertRowid,
      suggestIdea(post),
      stamp,
    ]);
    return getConversation(db, info.lastInsertRowid);
  } catch (error) {
    if (isUnique(error)) return null;
    throw error;
  }
}

export function setReplyOptions(db: DB, conversationId: number, replies: string[]): void {
  run(db, "UPDATE conversations SET reply_options = ? WHERE id = ?", [JSON.stringify(replies), conversationId]);
}

export function commitReply(db: DB, conversationId: number, replyText: string, now = new Date()): Person {
  const text = replyText.trim();
  if (!text) throw new Error("Write a reply before marking it sent.");
  if (text.length > 2000) throw new Error("Keep the reply under 2000 characters.");
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new Error("Conversation not found.");
  if (conversation.status === "replied") throw new Error("This conversation is already marked replied.");

  const today = localISODate(now);
  const followUp = addDays(today, 3);
  const stamp = now.toISOString();
  let personId = 0;

  transaction(db, () => {
    run(db, "UPDATE conversations SET status = 'replied', reply_text = ?, replied_at = ? WHERE id = ?", [
      text,
      stamp,
      conversationId,
    ]);
    const existing = getPersonByHandle(db, conversation.authorHandle);
    if (!existing) {
      const info = run(
        db,
        `INSERT INTO people (
          name, handle, profile_url, notes, tags, status, next_follow_up, created_at, updated_at
        ) VALUES (?, ?, ?, '', '', 'talking', ?, ?, ?)`,
        [
          conversation.authorName || conversation.authorHandle,
          conversation.authorHandle,
          profileUrlFor(conversation.authorHandle),
          followUp,
          stamp,
          stamp,
        ],
      );
      personId = info.lastInsertRowid;
    } else {
      const status: PersonStatus = existing.status === "new" ? "talking" : existing.status;
      const nextFollowUp = existing.nextFollowUp ?? followUp;
      run(db, "UPDATE people SET status = ?, next_follow_up = ?, updated_at = ? WHERE id = ?", [
        status,
        nextFollowUp,
        stamp,
        existing.id,
      ]);
      personId = existing.id;
    }
    run(
      db,
      "INSERT INTO interactions (person_id, conversation_id, kind, body, created_at) VALUES (?, ?, 'reply', ?, ?)",
      [personId, conversationId, text, stamp],
    );
  });

  const person = getPerson(db, personId);
  if (!person) throw new Error("Person could not be saved.");
  return person;
}

export function dismissConversation(db: DB, id: number): void {
  const conversation = getConversation(db, id);
  if (!conversation) throw new Error("Conversation not found.");
  transaction(db, () => {
    run(db, "UPDATE conversations SET status = 'dismissed' WHERE id = ?", [id]);
    run(db, "DELETE FROM post_ideas WHERE conversation_id = ? AND status != 'published'", [id]);
  });
}

export function listPeople(db: DB, filter?: { status?: PersonStatus; dueBy?: string }): Person[] {
  const where: string[] = [];
  const params: SQLInputValue[] = [];
  if (filter?.status) {
    where.push("p.status = ?");
    params.push(filter.status);
  }
  if (filter?.dueBy) {
    where.push("p.next_follow_up IS NOT NULL AND p.next_follow_up <= ?");
    params.push(filter.dueBy);
  }
  const sql = `
    SELECT p.*, (
      SELECT body FROM interactions i WHERE i.person_id = p.id ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    ) AS last_body,
    (
      SELECT created_at FROM interactions i WHERE i.person_id = p.id ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    ) AS last_at
    FROM people p
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY CASE WHEN p.next_follow_up IS NULL THEN 1 ELSE 0 END, p.next_follow_up ASC, p.updated_at DESC
  `;
  return rows(db, sql, params).map(personFrom);
}

export function getPerson(db: DB, id: number): Person | null {
  const row = one(
    db,
    `SELECT p.*, (
      SELECT body FROM interactions i WHERE i.person_id = p.id ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    ) AS last_body,
    (
      SELECT created_at FROM interactions i WHERE i.person_id = p.id ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    ) AS last_at
    FROM people p WHERE p.id = ?`,
    [id],
  );
  return row ? personFrom(row) : null;
}

export function getPersonByHandle(db: DB, handle: string): Person | null {
  const row = one(
    db,
    `SELECT p.*, (
      SELECT body FROM interactions i WHERE i.person_id = p.id ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    ) AS last_body,
    (
      SELECT created_at FROM interactions i WHERE i.person_id = p.id ORDER BY i.created_at DESC, i.id DESC LIMIT 1
    ) AS last_at
    FROM people p WHERE p.handle = ?`,
    [handle.toLowerCase()],
  );
  return row ? personFrom(row) : null;
}

export function createPerson(db: DB, input: { name: string; handle: string }, now = new Date()): Person {
  const handle = normalizeHandle(input.handle);
  if (isVbAccount(handle)) throw new Error("VB is not a person in ACC.");
  const name = limit(input.name || handle, 80, "Name") || handle;
  const stamp = now.toISOString();
  try {
    const info = run(
      db,
      `INSERT INTO people (name, handle, profile_url, notes, tags, status, created_at, updated_at)
       VALUES (?, ?, ?, '', '', 'new', ?, ?)`,
      [name, handle, profileUrlFor(handle), stamp, stamp],
    );
    return getPerson(db, info.lastInsertRowid)!;
  } catch (error) {
    if (isUnique(error)) throw new Error(`You already have @${handle} in People.`);
    throw error;
  }
}

export function updatePerson(
  db: DB,
  id: number,
  input: {
    name: string;
    handle: string;
    notes: string;
    tags: string[];
    status: PersonStatus;
    nextFollowUp: string | null;
  },
  now = new Date(),
): Person {
  const current = getPerson(db, id);
  if (!current) throw new Error("Person not found.");
  const handle = normalizeHandle(input.handle);
  const name = limit(input.name, 80, "Name") || handle;
  const notes = limit(input.notes, 5000, "Notes");
  if (!isPersonStatus(input.status)) throw new Error("Pick a status from the list.");
  try {
    run(
      db,
      `UPDATE people
       SET name = ?, handle = ?, profile_url = ?, notes = ?, tags = ?, status = ?, next_follow_up = ?, updated_at = ?
       WHERE id = ?`,
      [
        name,
        handle,
        profileUrlFor(handle),
        notes,
        input.tags.join("\n"),
        input.status,
        input.nextFollowUp,
        now.toISOString(),
        id,
      ],
    );
  } catch (error) {
    if (isUnique(error)) throw new Error(`You already have @${handle} in People.`);
    throw error;
  }
  return getPerson(db, id)!;
}

export function listInteractions(db: DB, personId: number): Interaction[] {
  return rows(
    db,
    "SELECT * FROM interactions WHERE person_id = ? ORDER BY created_at DESC, id DESC",
    [personId],
  ).map(interactionFrom);
}

export function addInteraction(
  db: DB,
  input: { personId: number; kind: "dm" | "note"; body: string; followUp?: string | null; dmDraft?: string | null },
  now = new Date(),
): void {
  const body = input.body.trim();
  if (!body) throw new Error(input.kind === "dm" ? "Write the DM before logging it." : "Write a note first.");
  if (body.length > 2000) throw new Error("Keep that under 2000 characters.");
  const person = getPerson(db, input.personId);
  if (!person) throw new Error("Person not found.");
  const stamp = now.toISOString();
  transaction(db, () => {
    run(db, "INSERT INTO interactions (person_id, conversation_id, kind, body, created_at) VALUES (?, NULL, ?, ?, ?)", [
      input.personId,
      input.kind,
      body,
      stamp,
    ]);
    if (input.kind === "dm") {
      run(db, "UPDATE people SET dm_draft = ?, next_follow_up = ?, updated_at = ? WHERE id = ?", [
        input.dmDraft ?? body,
        input.followUp ?? null,
        stamp,
        input.personId,
      ]);
    } else {
      run(db, "UPDATE people SET updated_at = ? WHERE id = ?", [stamp, input.personId]);
    }
  });
}

export function saveDmDraft(db: DB, personId: number, draft: string): void {
  if (!getPerson(db, personId)) throw new Error("Person not found.");
  run(db, "UPDATE people SET dm_draft = ?, updated_at = ? WHERE id = ?", [draft, new Date().toISOString(), personId]);
}

export function listOpenIdeas(db: DB): PostIdea[] {
  return rows(
    db,
    `SELECT i.*, c.author_handle, c.url AS conversation_url
     FROM post_ideas i
     LEFT JOIN conversations c ON c.id = i.conversation_id
     WHERE i.status != 'published'
     ORDER BY i.created_at DESC`,
  ).map(ideaFrom);
}

export function getIdea(db: DB, id: number): PostIdea | null {
  const row = one(
    db,
    `SELECT i.*, c.author_handle, c.url AS conversation_url
     FROM post_ideas i
     LEFT JOIN conversations c ON c.id = i.conversation_id
     WHERE i.id = ?`,
    [id],
  );
  return row ? ideaFrom(row) : null;
}

export function saveIdeaDraft(db: DB, id: number, draft: string): PostIdea {
  const idea = getIdea(db, id);
  if (!idea) throw new Error("Post idea not found.");
  const text = draft.trim();
  if (!text) throw new Error("Write something before saving the draft.");
  if (text.length > 2000) throw new Error("Keep the post under 2000 characters.");
  run(db, "UPDATE post_ideas SET draft = ?, status = 'drafted' WHERE id = ?", [text, id]);
  return getIdea(db, id)!;
}

export function publishIdea(db: DB, id: number, draft: string, url: string): void {
  const idea = getIdea(db, id);
  if (!idea) throw new Error("Post idea not found.");
  const text = draft.trim();
  if (!text) throw new Error("Write the post before marking it published.");
  if (text.length > 2000) throw new Error("Keep the post under 2000 characters.");
  run(db, "UPDATE post_ideas SET draft = ?, status = 'published', published_url = ? WHERE id = ?", [text, url, id]);
}

function conversationFrom(row: SqlRow): Conversation {
  const status = text(row.status);
  return {
    id: Number(row.id),
    source: row.source === "x" ? "x" : "manual",
    externalId: text(row.external_id),
    authorName: text(row.author_name),
    authorHandle: text(row.author_handle),
    text: text(row.text),
    url: text(row.url),
    why: text(row.why),
    score: Number(row.score || 0),
    status: status === "replied" || status === "dismissed" ? status : "new",
    replyText: text(row.reply_text) || null,
    replyOptions: parseOptions(row.reply_options),
    discoveredAt: text(row.discovered_at),
    repliedAt: text(row.replied_at) || null,
  };
}

function personFrom(row: SqlRow): Person {
  const status = text(row.status);
  return {
    id: Number(row.id),
    name: text(row.name),
    handle: text(row.handle),
    profileUrl: text(row.profile_url),
    notes: text(row.notes),
    tags: text(row.tags).split("\n").filter(Boolean),
    status: isPersonStatus(status) ? status : "new",
    nextFollowUp: text(row.next_follow_up) || null,
    dmDraft: text(row.dm_draft) || null,
    warm: Number(row.warm || 0) === 1,
    warmReason: text(row.warm_reason),
    about: text(row.about),
    latestPostId: text(row.latest_post_id),
    lastInteractionAt: text(row.last_at) || null,
    createdAt: text(row.created_at),
    updatedAt: text(row.updated_at),
    lastInteraction: text(row.last_body) || null,
  };
}

function interactionFrom(row: SqlRow): Interaction {
  const kind = text(row.kind);
  return {
    id: Number(row.id),
    personId: Number(row.person_id),
    conversationId: row.conversation_id == null ? null : Number(row.conversation_id),
    kind: kind === "dm" || kind === "note" || kind === "inbound" ? kind : "reply",
    body: text(row.body),
    createdAt: text(row.created_at),
  };
}

function ideaFrom(row: SqlRow): PostIdea {
  const status = text(row.status);
  return {
    id: Number(row.id),
    conversationId: row.conversation_id == null ? null : Number(row.conversation_id),
    title: text(row.title),
    draft: text(row.draft) || null,
    status: status === "drafted" || status === "published" ? status : "idea",
    publishedUrl: text(row.published_url) || null,
    createdAt: text(row.created_at),
    authorHandle: text(row.author_handle) || null,
    conversationUrl: text(row.conversation_url) || null,
  };
}

function parseOptions(value: SQLInputValue | bigint | undefined): string[] {
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item).trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function rows(db: DB, sql: string, params: SQLInputValue[] = []): SqlRow[] {
  return db.prepare(sql).all(...params) as SqlRow[];
}

function one(db: DB, sql: string, params: SQLInputValue[] = []): SqlRow | undefined {
  return db.prepare(sql).get(...params) as SqlRow | undefined;
}

function run(db: DB, sql: string, params: SQLInputValue[] = []): { lastInsertRowid: number } {
  const info = db.prepare(sql).run(...params);
  return { lastInsertRowid: Number(info.lastInsertRowid) };
}

function text(value: SQLInputValue | bigint | undefined): string {
  if (value == null) return "";
  return String(value);
}

function limit(value: string, max: number, label: string): string {
  const trimmed = value.trim();
  if (trimmed.length > max) throw new Error(`${label} is too long.`);
  return trimmed;
}

function isUnique(error: unknown): boolean {
  return error instanceof Error && /UNIQUE/i.test(error.message);
}
