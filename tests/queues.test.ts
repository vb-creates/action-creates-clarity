import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { confirmReplied } from "../lib/cadence-store";
import { enqueueCadenceTap, stageMark } from "../lib/acc-sync";
import { syncPeopleJson } from "../lib/import-people";
import { leadFor, queueDeck } from "../lib/networking";
import { assignQueue, cardLead, draftLabel, goHref, httpsLink, intentHref, labelTarget, linkHost, prefilledUrl, queueCounts, replyComposerUrl, safeGoUrl, statusUrl, todayFromGenerated } from "../lib/queues";
import { get } from "../lib/sql";
import { tempDb } from "./helpers";

const now = new Date("2026-11-15T13:40:00+05:30");

test("draft labels use the feed label, then the style name, then Draft N", () => {
  assert.equal(draftLabel({ label: "V1 · 01 · Attention + Perspective" }), "V1 · 01 · Attention + Perspective");
  assert.equal(draftLabel({ style: "6 PAS(O)" }), "PAS(O)");
  assert.equal(draftLabel({ n: 1, situation: "01", style: "2 Attention + Perspective" }), "Attention + Perspective");
  assert.equal(draftLabel({ variation: 5, situation: "01", style: "12 Problem → why → process" }), "Problem → why → process");
  assert.equal(draftLabel({ style: "6 PP", angle: "Pyramid" }), "PP");
  assert.equal(draftLabel({ angle: "Pyramid" }), "Pyramid");
  assert.equal(draftLabel({ origin: "next_draft" }), "Draft 1");
  assert.equal(draftLabel({ origin: "suggestion", variation: 3 }), "Draft 3");
});

test("card lines come from the feed and do not invent a missing post", () => {
  const base = { name: "Ada", handle: "ada", reason: "Surfaced today.", source: "growth_list", profileUrl: "https://x.com/ada", yourPost: null, theirPostUrl: "https://x.com/ada/status/99", daysSinceTalk: 5, daysSinceReply: 4, nudge: "" };
  assert.equal(cardLead({ ...base, queue: "new_today" }).map((part) => part.text).join(""), "Ada (@ada) is new today, found via growth_list. Here's their post");
  assert.equal(cardLead({ ...base, queue: "new_today" }).at(-1)?.href, "https://x.com/ada/status/99");
  assert.equal(cardLead({ ...base, queue: "new_today", source: "" }).map((part) => part.text).join(""), "Ada (@ada). Surfaced today.");
  assert.equal(cardLead({ ...base, queue: "followup_due" }).map((part) => part.text).join(""), "Ada (@ada) is a follow-up, 5 days since you last talked. Here's Ada's new post");
  assert.equal(cardLead({ ...base, queue: "followup_due", daysSinceTalk: 1 }).map((part) => part.text).join(""), "Ada (@ada) is a follow-up, 1 day since you last talked. Here's Ada's new post");
  assert.equal(cardLead({ ...base, queue: "waiting", nudge: "2026-11-18" }).map((part) => part.text).join(""), "Ada (@ada), you replied 4 days ago, no answer yet. Next nudge 18 Nov");
  const quote = cardLead({ ...base, queue: "my_comments", yourPost: { text: "codex made me set up cloudfare as a whole new provider", url: "https://x.com/VaibhavCreates/status/7" } });
  assert.equal(quote.map((part) => part.text).join(""), "Ada (@ada) commented on your 'codex made me set up cloudfare' tweet");
  assert.equal(quote.find((part) => part.href?.includes("/status/7"))?.text, "codex made me set up cloudfare");
  assert.equal(cardLead({ ...base, queue: "my_comments", yourPost: { text: "", url: "https://x.com/VaibhavCreates/status/7" } }).map((part) => part.text).join(""), "Ada (@ada) commented on your post");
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
  assert.equal(linkHost(""), "twitter.com");
  assert.equal(linkHost("x.com"), "x.com");
  assert.match(statusUrl("ada", "99", "twitter.com"), /^https:\/\/twitter\.com\/ada\/status\/99$/);
  assert.equal(statusUrl("ada", "", "twitter.com"), "");
  assert.match(prefilledUrl({ tweetId: "99", text: "Hi" }, "twitter.com"), /in_reply_to=99/);
  assert.equal(prefilledUrl({ tweetId: "", text: "Hi" }), "");
  assert.equal(prefilledUrl({ intentUrl: "https://x.com/intent/post?text=Hi", tweetId: "" }), "");
  assert.equal(goHref("x://intent/post"), "");
  assert.equal(safeGoUrl("javascript:alert(1)"), "");
  assert.match(goHref("https://twitter.com/ada/status/99"), /^\/go\?u=/);
  assert.equal(safeGoUrl("https://example.com/intent/tweet?in_reply_to=99&text=hi"), "");
  assert.equal(safeGoUrl("https://twitter.com/intent/tweet?text=hi"), "");
  assert.equal(safeGoUrl("https://x.com/messages/compose?text=hi"), "");
  assert.equal(goHref("https://twitter.com/intent/post?text=standalone"), "");
  assert.match(intentHref({ intentUrl: "https://x.com/intent/post?in_reply_to=99&text=Hi" }, "twitter.com"), /^https:\/\/twitter\.com\/intent\/tweet/);
  assert.match(intentHref({ kind: "dm", handle: "ada", xUserId: "42", text: "Hello" }), /^https:\/\/x\.com\/messages\/compose/);
});

test("a reply composer keeps the exact draft and refuses a bare compose", () => {
  const samples = [
    "hi",
    "line\nbreak",
    "say \"this\" & that",
    "tag #build @ada",
    "plus + one",
    "emoji 😀",
    "mix\n\"q\" & #t @a 😀 +",
  ];
  for (const text of samples) {
    const url = replyComposerUrl(text, "2121468251582685218", "twitter.com");
    const parsed = new URL(url);
    assert.equal(parsed.hostname, "twitter.com");
    assert.equal(parsed.pathname, "/intent/tweet");
    assert.match(parsed.searchParams.get("in_reply_to") || "", /^\d+$/);
    assert.equal(parsed.searchParams.get("text"), text);
  }
  assert.equal(replyComposerUrl("hi", "", "twitter.com"), "");
  assert.equal(replyComposerUrl("hi", "12abc", "twitter.com"), "");
  assert.equal(replyComposerUrl("hi", "12.5", "twitter.com"), "");
  assert.equal(prefilledUrl({ tweetId: "nope", text: "hi" }), "");
  const long = replyComposerUrl("a".repeat(5000), "99", "twitter.com");
  assert.ok(long.length > 4000);
  assert.equal(labelTarget({ prefilled: long, href: "https://twitter.com/ada/status/99", kind: "public_reply" }).mode, "post");
  assert.equal(labelTarget({ prefilled: long, href: "https://twitter.com/ada/status/99", kind: "public_reply" }).url, "https://twitter.com/ada/status/99");
  assert.equal(labelTarget({ prefilled: "", href: "https://twitter.com/ada/status/99", kind: "dm" }).mode, "copy");
  assert.equal(labelTarget({ prefilled: "", href: "", kind: "public_reply" }).mode, "copy");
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
    assert.equal(leadFor(fresh.cards[0], 0).map((part) => part.text).join(""), "Ada (@ada) is new today, found via growth_list. Here's their post");
    assert.equal(leadFor(comments.cards[0], 0).map((part) => part.text).join(""), "Bea (@bea) commented on your post");
    assert.match(fresh.cards[0].drafts[0].href, /\/ada\/status\/99$/);
    assert.match(fresh.cards[0].drafts[0].prefilled, /in_reply_to=99/);
    assert.equal(comments.cards[0].drafts[0].href, "");
    assert.equal(comments.cards[0].drafts[0].prefilled, "");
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
    const today = "2026-11-15";
    const raw = fs.readFileSync("tests/fixtures/reply_guy_v2.json", "utf8");
    const data = JSON.parse(raw) as { people: unknown[]; queues: Record<string, number> };
    const result = syncPeopleJson(db, raw, now);
    assert.equal(result.rejected.length, 0);
    assert.equal(data.people.length, 229);
    const deck = queueDeck(db, "new_today", "x.com", today);
    assert.deepEqual(deck.counts, { new_today: 34, waiting: 62, my_comments: 27, followup_due: 8 });
    assert.equal(deck.counts.new_today + deck.counts.waiting + deck.counts.my_comments + deck.counts.followup_due, 131);
    const none = 229 - 131;
    assert.equal(none, data.queues.none);
    for (const queue of ["new_today", "waiting", "my_comments", "followup_due"] as const) {
      const cards = queueDeck(db, queue, "x.com", today).cards;
      assert.equal(cards.length, deck.counts[queue]);
      for (const card of cards) {
        assert.ok(card.name);
        assert.ok(card.handle);
        for (const draft of card.drafts) {
          assert.ok(draft.label);
          if (!draft.tweetId) {
            assert.equal(draft.href, "");
            assert.equal(draft.prefilled, "");
          } else {
            assert.match(draft.href, /\/status\/\d+$/);
            assert.match(draft.prefilled, /[?&]in_reply_to=\d+/);
            assert.doesNotMatch(draft.href, /intent\/(?:post|tweet)/);
            const parsed = new URL(draft.prefilled);
            assert.match(parsed.searchParams.get("in_reply_to") || "", /^\d+$/);
            assert.equal(parsed.searchParams.get("text"), draft.text);
            assert.equal(parsed.searchParams.get("in_reply_to"), draft.tweetId);
          }
          if (draft.href) {
            assert.equal(new URL(draft.href).protocol, "https:");
            assert.doesNotMatch(draft.href, /^(x|twitter):/i);
          }
        }
        if (card.dm) assert.equal(card.target, null);
      }
    }
    const comments = queueDeck(db, "my_comments", "x.com", today).cards;
    const dm = comments.find((card) => card.handle === "anishamwrites");
    assert.equal(dm?.dm, true);
    assert.equal(dm?.target, null);
    assert.equal(dm?.drafts[0].label, "Draft 1");
    const mixed = queueDeck(db, "new_today", "x.com", today).cards.find((card) => card.handle === "devfaizanali");
    assert.ok(mixed && mixed.groups.length > 1);
    for (const group of mixed?.groups || []) {
      const ids = new Set(group.drafts.map((draft) => draft.tweetId).filter(Boolean));
      assert.ok(ids.size <= 1);
      assert.equal(group.target?.authorHandle?.startsWith("@") || false, false);
    }
    assert.equal(leadFor(mixed!, 0).map((part) => part.text).join("").includes("@@"), false);
    assert.match(leadFor(mixed!, 0).map((part) => part.text).join(""), /is new today, found via growth_list/);
    const adhil = comments.find((card) => card.handle === "adhilbuilds");
    const adhilLead = leadFor(adhil!, 0);
    assert.equal(adhilLead.map((part) => part.text).join(""), "Adhil (@adhilbuilds) commented on your 'codex made me set up cloudfare' tweet");
    assert.equal(adhilLead[0].href, "https://x.com/adhilbuilds");
    assert.match(adhilLead.find((part) => part.text.startsWith("codex"))?.href || "", /VaibhavCreates\/status\//);
    const follow = queueDeck(db, "followup_due", "x.com", today).cards[0];
    assert.match(leadFor(follow, 0).map((part) => part.text).join(""), /is a follow-up, \d+ days? since you last talked/);
    const waiting = queueDeck(db, "waiting", "x.com", today).cards.find((card) => card.handle === "mrresultss");
    assert.equal(leadFor(waiting!, 0).map((part) => part.text).join(""), "Isaac S. (@mrresultss), you replied 1 day ago, no answer yet");
    const dragan = comments.find((card) => card.handle === "dramaricic");
    const draganPost = dragan?.groups.find((group) => group.target?.parent?.text);
    assert.match(draganPost?.target?.text || "", /That is true and point itself/);
    assert.match(draganPost?.target?.parent?.text || "", /Funny actually/);
    assert.equal(draganPost?.target?.parent?.authorHandle, "VaibhavCreates");
    const mick = comments.find((card) => card.handle === "mickdeboer");
    assert.match(mick?.groups.find((group) => group.target?.text)?.target?.text || "", /Absolutely love that VB/);
    assert.match(mick?.groups.find((group) => group.target?.parent?.text)?.target?.parent?.text || "", /I joined a space/);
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
