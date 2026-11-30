import "./people-workspace.test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { PeopleV2 } from "../components/people-v2";
import { peopleBoard, type FlowCard } from "../lib/people-flow";
import { tempDb } from "./helpers";

function person(db: ReturnType<typeof tempDb>, handle: string, name: string) {
  const info = db.prepare("INSERT INTO people (name, handle, profile_url, notes, tags, status, created_at, updated_at, x_user_id) VALUES (?, ?, ?, '', '', 'new', '', '', '')").run(name, handle, `https://x.com/${handle}`);
  return Number(info.lastInsertRowid);
}

function flow(db: ReturnType<typeof tempDb>, personId: number, queue: string, postId: string, text: string, repliedAt: string) {
  db.prepare(`INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, avatar_url, tries, exchanges, entered_on, last_reply_text, last_reply_at, source)
    VALUES (?, ?, ?, ?, ?, '2026-11-22T08:00:00+05:30', '{}', '', 0, 0, '2026-11-22', '', ?, 'test')`).run(personId, queue, postId, text, `https://x.com/i/status/${postId}`, repliedAt);
}

test("every tab badge matches the cards that tab shows", () => {
  const db = tempDb();
  const ada = person(db, "ada", "Ada");
  const bea = person(db, "bea", "Bea");
  const old = person(db, "oldwait", "Old");
  const blank = person(db, "blankwait", "Blank");
  const cy = person(db, "cy", "Cy");
  flow(db, ada, "to_reply", "501", "Synthetic post with text.", "");
  flow(db, bea, "waiting", "502", "Synthetic waiting post.", "2026-11-22T09:00:00+05:30");
  flow(db, old, "waiting", "503", "Old waiting post that the reset hides.", "2026-11-10T09:00:00+05:30");
  flow(db, blank, "waiting", "504", "   ", "2026-11-22T09:00:00+05:30");
  flow(db, cy, "keep", "505", "Synthetic keep post.", "");
  const board = peopleBoard(db);
  const tabs = ["new_today", "waiting", "keep", "dm_review", "in_conversation", "dormant"] as const;
  for (const tab of tabs) {
    assert.equal(board.counts[tab], board.flow[tab].length, tab);
  }
  assert.deepEqual(board.flow.waiting.map((card) => card.handle), ["bea"]);
  assert.equal(board.counts.waiting, 1);
  assert.equal(board.counts.new_today, 1);
  assert.equal(board.counts.keep, 1);
  const html = renderToStaticMarkup(createElement(PeopleV2, {
    queue: "waiting",
    syncedAt: "",
    counts: board.counts,
    note: "",
    lastBatch: "",
    cards: board.flow.waiting,
    chats: [],
    comments: [],
  }));
  assert.match(html, /People \(1\)/);
  assert.match(html, /Bea/);
  assert.equal(html.includes("Nothing in this queue"), false);
  assert.match(html, /queue=waiting[\s\S]{0,120}count-badge terra">1</);
});

function card(handle: string, queue: FlowCard["queue"]): FlowCard {
  return {
    id: handle.length, name: handle, handle, queue, postId: "600", postText: `${handle} wrote a synthetic post.`, postUrl: "",
    postCreatedAt: "2026-11-22T08:00:00+05:30", metrics: {}, avatarUrl: "", tries: 0, exchanges: 0, lastReplyText: "", lastReplyAt: "2026-11-22T09:00:00+05:30",
    replyUrl: "", dmStartedAt: "", suggestions: [],
    bio: "", profileUrl: `https://x.com/${handle}`, pillar: "", topicId: "", whyMatch: "",
  };
}

test("a queue change renders that queue's cards from the new props", () => {
  const waiting = renderToStaticMarkup(createElement(PeopleV2, {
    key: "waiting",
    queue: "waiting",
    syncedAt: "",
    counts: { new_today: 0, waiting: 1, keep: 1 },
    note: "",
    lastBatch: "",
    cards: [card("bea", "waiting")],
    chats: [],
    comments: [],
  }));
  const keep = renderToStaticMarkup(createElement(PeopleV2, {
    key: "keep",
    queue: "keep",
    syncedAt: "",
    counts: { new_today: 0, waiting: 1, keep: 1 },
    note: "",
    lastBatch: "",
    cards: [card("cy", "keep")],
    chats: [],
    comments: [],
  }));
  assert.match(waiting, /bea wrote a synthetic post/);
  assert.equal(waiting.includes("cy wrote"), false);
  assert.match(keep, /cy wrote a synthetic post/);
  assert.equal(keep.includes("bea wrote"), false);
  assert.match(waiting, /People \(1\)/);
  assert.match(keep, /People \(1\)/);
});
