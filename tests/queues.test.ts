import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { confirmReplied } from "../lib/cadence-store";
import { enqueueCadenceTap, stageMark } from "../lib/acc-sync";
import { syncPeopleJson } from "../lib/import-people";
import { queueDeck } from "../lib/networking";
import { assignQueue, draftLabel, httpsLink, intentHref, queueCounts, todayFromGenerated } from "../lib/queues";
import { get } from "../lib/sql";
import { tempDb } from "./helpers";

const now = new Date("2026-11-15T13:40:00+05:30");

test("draft labels use the feed label, or variation, situation, and style without the leading number", () => {
  assert.equal(draftLabel({ label: "V1 · 01 · Attention + Perspective" }), "V1 · 01 · Attention + Perspective");
  assert.equal(draftLabel({ n: 1, situation: "01", style: "2 Attention + Perspective" }), "V1 · 01 · Attention + Perspective");
  assert.equal(draftLabel({ variation: 5, situation: "01", style: "12 Problem → why → process" }), "V5 · 01 · Problem → why → process");
  assert.equal(draftLabel({ style: "6 PP", angle: "Pyramid" }), "V1 · Pyramid");
  assert.equal(draftLabel({ origin: "next_draft" }), "Draft 1");
  assert.equal(draftLabel({ origin: "suggestion", variation: 1 }), "Draft 1");
});

test("every generated link is https and has no app scheme", () => {
  const samples = [
    intentHref({ intentUrl: "https://x.com/intent/post?in_reply_to=99&text=Hi", text: "Hi", tweetId: "99" }),
    intentHref({ intentUrl: "https://x.com/intent/post?in_reply_to=99&text=Hi", text: "Hi", tweetId: "99" }, "twitter.com"),
    intentHref({ tweetId: "99", text: "Say this & that" }),
    intentHref({ kind: "dm", handle: "ada", xUserId: "42", text: "Hello" }),
    httpsLink("https://x.com/ada/status/99", "twitter.com"),
    httpsLink("x://intent/post", "x.com"),
    httpsLink("twitter://user?screen_name=ada", "x.com"),
  ];
  for (const href of samples) {
    if (!href) continue;
    assert.equal(new URL(href).protocol, "https:");
    assert.doesNotMatch(href, /^(x|twitter):/i);
  }
  assert.equal(httpsLink("x://intent/post"), "");
  assert.match(intentHref({ intentUrl: "https://x.com/intent/post?in_reply_to=99&text=Hi" }, "twitter.com"), /^https:\/\/twitter\.com\/intent\/tweet/);
  assert.match(intentHref({ kind: "dm", handle: "ada", xUserId: "42", text: "Hello" }), /^https:\/\/x\.com\/messages\/compose/);
});

test("schema v2 queues come from the queue field, and a null reply target does not break the card", () => {
  const db = tempDb();
  try {
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      queues: { counts: { new_today: 1, waiting: 0, my_comments: 1, followup_due: 0 } },
      people: [
        {
          handle: "@ada",
          display_name: "Ada",
          x_user_id: "42",
          queue: "new_today",
          queue_reason: "Surfaced today.",
          exchanges: [],
          suggestions: [{
            source: "growth_list",
            kind: "new_person",
            surfaced_at: "2026-11-15T09:00:00+05:30",
            post_url: "https://x.com/ada/status/99",
            drafts: [{
              label: "V1 · 01 · Attention + Perspective",
              variation: 1,
              situation: "01",
              style: "Attention + Perspective",
              text: "The invoicing page is the part I would keep.",
              intent_url: "https://x.com/intent/post?in_reply_to=99&text=The%20invoicing%20page",
              reply_target: {
                tweet_id: "99",
                url: "https://x.com/ada/status/99",
                author_handle: "ada",
                author_name: "Ada",
                text: "Shipped the invoicing page.",
                created_at: "2026-11-15T08:00:00+05:30",
                parent_post: { url: "https://x.com/greg/status/7", author_handle: "greg", text: "What shipped?" },
              },
            }],
          }],
        },
        {
          handle: "@bea",
          display_name: "Bea",
          queue: "my_comments",
          queue_reason: "They commented.",
          pending_vb_reply: true,
          exchanges: [{ date: "2026-11-15T10:00:00+05:30", side: "them", link: "https://x.com/bea/status/5", note: "" }],
          next_draft: { kind: "public_reply", text: "Thanks for this.", label: "Next step", reply_target: null, intent_url: null, situation: null, style: null },
        },
        { handle: "@cy", display_name: "Cy", queue: null, queue_reason: null, exchanges: [] },
      ],
    }), now);
    const fresh = queueDeck(db, "new_today");
    const comments = queueDeck(db, "my_comments");
    assert.deepEqual(fresh.counts, { new_today: 1, waiting: 0, my_comments: 1, followup_due: 0 });
    assert.equal(fresh.cards.length, 1);
    assert.equal(fresh.cards[0].handle, "ada");
    assert.equal(fresh.cards[0].reason, "Surfaced today.");
    assert.equal(fresh.cards[0].target?.text, "Shipped the invoicing page.");
    assert.equal(fresh.cards[0].target?.parent?.authorHandle, "greg");
    assert.equal(fresh.cards[0].drafts[0].label, "V1 · 01 · Attention + Perspective");
    assert.match(fresh.cards[0].drafts[0].href, /^https:\/\/x\.com\/intent\/post/);
    assert.equal(comments.cards[0].handle, "bea");
    assert.equal(comments.cards[0].target, null);
    assert.equal(comments.cards[0].drafts[0].label, "Next step");
    assert.equal(queueDeck(db, "waiting").cards.length, 0);
    const id = Number(get(db, "SELECT id FROM people WHERE handle = 'ada'")?.id);
    const draftId = fresh.cards[0].drafts[0].id;
    const before = { status: "active", stage: "engaging" };
    confirmReplied(db, id, "https://x.com/ada/status/99", now, fresh.cards[0].drafts[0].text, draftId);
    const outbox = path.join(os.tmpdir(), `acc-done-${Date.now()}.jsonl`);
    const event = enqueueCadenceTap(db, {
      personId: id,
      action: "vb_replied",
      draftId,
      stageBefore: stageMark(before),
      stageAfter: "dm",
      nextDue: "2026-11-16",
    }, outbox);
    assert.equal(event?.action, "vb_replied");
    assert.equal(event?.draft_used?.text, "The invoicing page is the part I would keep.");
    assert.equal(JSON.parse(fs.readFileSync(outbox, "utf8")).event_id, event?.event_id);
  } finally {
    db.close();
  }
});

test("the live schema v2 feed matches the published queue counts", () => {
  const db = tempDb();
  try {
    const raw = fs.readFileSync("tests/fixtures/reply_guy_v2.json", "utf8");
    const data = JSON.parse(raw) as { people: unknown[]; queues: Record<string, number> };
    const result = syncPeopleJson(db, raw, now);
    assert.equal(result.rejected.length, 0);
    assert.equal(data.people.length, 224);
    const deck = queueDeck(db, "new_today");
    assert.deepEqual(deck.counts, { new_today: 29, waiting: 63, my_comments: 27, followup_due: 7 });
    assert.equal(deck.counts.new_today + deck.counts.waiting + deck.counts.my_comments + deck.counts.followup_due, 126);
    const none = 224 - 126;
    assert.equal(none, data.queues.none);
    for (const queue of ["new_today", "waiting", "my_comments", "followup_due"] as const) {
      const cards = queueDeck(db, queue).cards;
      assert.equal(cards.length, deck.counts[queue]);
      for (const card of cards) {
        assert.ok(card.name);
        assert.ok(card.handle);
        for (const draft of card.drafts) {
          assert.ok(draft.label);
          if (draft.href) {
            assert.equal(new URL(draft.href).protocol, "https:");
            assert.doesNotMatch(draft.href, /^(x|twitter):/i);
          }
        }
        if (card.dm) assert.equal(card.target, null);
      }
    }
    const dm = queueDeck(db, "my_comments").cards.find((card) => card.handle === "anishamwrites");
    assert.equal(dm?.dm, true);
    assert.equal(dm?.target, null);
    assert.equal(dm?.drafts[0].label, "Draft 1");
    const mixed = queueDeck(db, "new_today").cards.find((card) => card.handle === "devfaizanali");
    assert.ok(mixed && mixed.groups.length > 1);
    for (const group of mixed?.groups || []) {
      const ids = new Set(group.drafts.map((draft) => draft.tweetId).filter(Boolean));
      assert.ok(ids.size <= 1);
      assert.equal(group.target?.authorHandle?.startsWith("@") || false, false);
    }
  } finally {
    db.close();
  }
});

test("the attached v1 feed falls into the four queues by the old rules", () => {
  const file = "/home/ubuntu/.cursor/projects/agent-repos-action-creates-clarity/uploads/reply_guy_contacts_3819.json";
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as { generated_at?: string; people: Array<Record<string, unknown>> };
  const today = todayFromGenerated(data.generated_at);
  const placed = data.people.map((person) => assignQueue(person, 0, today));
  const counts = queueCounts(placed);
  assert.deepEqual(counts, { new_today: 29, waiting: 63, my_comments: 27, followup_due: 7 });
  assert.equal(placed.filter((item) => item.queue === "new_today").every((item) => item.reason.includes("Surfaced")), true);
});
