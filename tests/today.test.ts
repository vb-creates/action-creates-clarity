import assert from "node:assert/strict";
import test from "node:test";
import { askBrain } from "../lib/brain";
import { buildGreeting, recordVisit, rebuildFocus, rememberEdit, saveCheckIn, voiceBlock } from "../lib/checkin";
import { addInboxItem } from "../lib/inbox";
import { importKnowledge, retrieve } from "../lib/knowledge";
import { dismissSlot, draftSlots, ensureSlots, markSlotOpened, pullCalendar, readySlots, saveSlotText } from "../lib/posts";
import { all, run } from "../lib/sql";
import { istDate, shiftDay } from "../lib/ist";
import { activeLibrary } from "../lib/method";
import { saveDirection } from "../lib/onboarding";
import { postIntent, replyIntent, setSpendCapCents } from "../lib/xguard";
import { pullFromX } from "../lib/discover";
import { saveProfile } from "../lib/db";
import { manualAi, profileInput, tempDb } from "./helpers";

const now = new Date("2026-11-08T08:00:00+05:30");

test("greeting recaps a decision from six days ago and counts open days", async () => {
  const db = tempDb();
  try {
    const today = istDate(now);
    recordVisit(db, now);
    recordVisit(db, now);
    run(db, "INSERT INTO visits (day, opened_at) VALUES (?, ?)", [shiftDay(today, -6), now.toISOString()]);
    run(
      db,
      `INSERT INTO daily_logs (day, transcript, greeting, plans, decisions, wins, misses, topics, interests, learned, acknowledgement, created_at, updated_at)
       VALUES (?, '', '', '', ?, '', '', '', '', '', '', ?, ?)`,
      [shiftDay(today, -6), "no funnels", now.toISOString(), now.toISOString()],
    );
    const greeting = buildGreeting(db, now);
    assert.match(greeting, /Day /);
    assert.match(greeting, /6 days ago we decided no funnels/);
    assert.match(greeting, /What's on your mind today/);
    assert.doesNotMatch(greeting, /No check-in/);
    assert.doesNotMatch(greeting, /No decision/);
    assert.equal(recordVisit(db, now).daysOpened, 2);
  } finally {
    db.close();
  }
});

test("check-in stores topics and a post intent click ticks today's focus", async () => {
  const db = tempDb();
  try {
    saveProfile(db, profileInput);
    const saved = await saveCheckIn(db, "plan: ship the check-in\nlearned: people answer when the post is specific\ninterested in distribution", manualAi, now);
    assert.match(saved.log.plans, /ship the check-in/);
    assert.match(saved.log.learned, /specific/);
    assert.ok(saved.log.interests.includes("distribution") || saved.acknowledgement.length > 0);
    await draftSlots(db, manualAi, now);
    const before = rebuildFocus(db, now);
    const post = before.find((item) => item.kind === "post");
    assert.ok(post);
    assert.equal(post?.done, false);
    const slot = ensureSlots(db, now)[0];
    markSlotOpened(db, slot.id, now);
    const after = rebuildFocus(db, now);
    assert.equal(after.find((item) => item.kind === "post" && item.href.includes(slot.slot.replace(":", "")))?.done, true);
  } finally {
    db.close();
  }
});

test("reply intent is prefilled and both draft and final are stored", () => {
  const url = replyIntent("Still working on this one.", "1842000000000000001");
  const parsed = new URL(url);
  assert.equal(parsed.origin + parsed.pathname, "https://x.com/intent/post");
  assert.equal(parsed.searchParams.get("in_reply_to"), "1842000000000000001");
  assert.match(parsed.searchParams.get("text") || "", /Still working/);
  assert.equal(new URL(postIntent("Sell before you build.")).searchParams.get("text"), "Sell before you build.");

  const db = tempDb();
  try {
    const slot = ensureSlots(db, now)[0];
    saveSlotText(db, slot.id, "Feedback hits different.", "Feedback from someone doesn't sound the same.", now);
    const edit = all(db, "SELECT draft, final_text FROM voice_edits")[0];
    assert.match(String(edit.draft), /hits different/);
    assert.match(String(edit.final_text), /doesn't sound the same/);
    assert.match(voiceBlock(db), /isn't X, it's Y/);
  } finally {
    db.close();
  }
});

test("a second reply marks someone warm and the spend cap blocks X", async () => {
  const db = tempDb();
  try {
    addInboxItem(db, {
      url: "https://x.com/minaops/status/11",
      text: "nice post",
      name: "Mina",
      handle: "minaops",
    }, now);
    addInboxItem(db, {
      url: "https://x.com/minaops/status/12",
      text: "and another thought",
      name: "Mina",
      handle: "minaops",
    }, now);
    const person = all(db, "SELECT warm, warm_reason FROM people WHERE handle = 'minaops'")[0];
    assert.equal(Number(person.warm), 1);
    assert.match(String(person.warm_reason), /more than once/);

    setSpendCapCents(db, 0);
    saveProfile(db, profileInput);
    let calls = 0;
    await assert.rejects(
      () => pullFromX(db, manualAi, { ACC_X_BEARER_TOKEN: "token" }, async () => {
        calls += 1;
        throw new Error("should not fetch");
      }),
      /cap/,
    );
    assert.equal(calls, 0);
  } finally {
    db.close();
  }
});

test("brain answers from a pasted page and calendar sync can be skipped without a token", async () => {
  const db = tempDb();
  try {
    importKnowledge(db, { title: "Strategy Brain", body: "No sprints and no funnels. Build in public." });
    const hits = retrieve(db, "Are funnels allowed?");
    assert.equal(hits[0].title, "Strategy Brain");
    const answer = await askBrain(db, manualAi, "Are funnels allowed?");
    assert.match(answer.body, /Strategy Brain/);
    assert.match(answer.body, /no funnels/i);
    assert.equal(answer.sources[0].title, "Strategy Brain");
    const missed = await askBrain(db, manualAi, "What is the capital of France?");
    assert.match(missed.body, /don't have/);
    assert.equal(await pullCalendar(db, { ACC_NOTION_TOKEN: "" }), 0);
  } finally {
    db.close();
  }
});

test("calendar pull links today's S1 row and does not post", async () => {
  const db = tempDb();
  try {
    let method = "";
    const linked = await pullCalendar(db, { ACC_NOTION_TOKEN: "token" }, async (url, init) => {
      method = init?.method || "";
      assert.match(String(url), /e79feee0-55c8-48f8-8d1d-368e079bda9b\/query/);
      return new Response(JSON.stringify({
        results: [{ id: "page-1", properties: { Slot: { select: { name: "S1" } } } }],
      }), { status: 200 });
    }, now);
    assert.equal(method, "POST");
    assert.equal(linked, 1);
    const slot = ensureSlots(db, now).find((item) => item.slot === "07:30");
    assert.equal(slot?.notionPageId, "page-1");
  } finally {
    db.close();
  }
});

test("onboarding is a direction, and Dan Koe stays off until he is picked", () => {
  const db = tempDb();
  try {
    assert.equal(activeLibrary(db).id, "acc");
    saveDirection(db, { name: "Mina", interests: ["Build in Public", "AI", "Design & UX"], goals: ["brand"], pace: "Light", duration: 60 });
    assert.equal(activeLibrary(db).id, "acc");
    assert.equal(activeLibrary(db).sources(db).some((source) => /Dan Koe/i.test(source.title)), false);
    saveDirection(db, { name: "VB", influences: ["Dan Koe"] });
    assert.equal(activeLibrary(db).id, "influences");
    const source = activeLibrary(db).sources(db).find((item) => /Dan Koe/i.test(item.title));
    assert.ok(source);
    assert.match(source?.excerpt || "", /public/i);
    assert.doesNotMatch(source?.excerpt || "", /Writing Intelligence/);
    const slots = ensureSlots(db, now);
    assert.equal(slots[0].purpose, "Build log");
    dismissSlot(db, slots[0].id);
    assert.equal(readySlots(db, istDate(now)).some((slot) => slot.id === slots[0].id), false);
  } finally {
    db.close();
  }
});
