import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyPersonTap } from "../lib/person-tap";
import { syncPeopleJson } from "../lib/import-people";
import { queueDeck } from "../lib/networking";
import { advanceTap, requestTap } from "../lib/taps";
import { tempDb } from "./helpers";

test("a second tap while the first is pending is ignored and the advance is immediate", () => {
  const first = requestTap([], {
    personId: 7,
    action: "replied",
    nextHref: "/people?queue=new_today&at=1",
    backHref: "/people?queue=new_today&at=0",
    fields: { intent: "replied" },
    eventId: "evt-1",
  });
  assert.equal(first.accepted, true);
  assert.equal(advanceTap(first.tap).toast, "Saved");
  assert.equal(advanceTap(first.tap).href, "/people?queue=new_today&at=1");
  const second = requestTap(first.queue, {
    personId: 7,
    action: "replied",
    nextHref: "/people?queue=new_today&at=2",
    backHref: "/people?queue=new_today&at=1",
    fields: { intent: "replied" },
    eventId: "evt-2",
  });
  assert.equal(second.accepted, false);
  assert.equal(second.tap.eventId, "evt-1");
  assert.equal(second.queue.length, 1);
});

test("posting the same event id twice writes one outbox row", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-tap-${Date.now()}.jsonl`);
  try {
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      people: [{ handle: "@ada", display_name: "Ada", queue: "new_today", exchanges: [], suggestions: [] }],
    }), new Date("2026-11-15T13:40:00+05:30"));
    const personId = Number(db.prepare("SELECT id FROM people WHERE handle = 'ada'").get().id);
    const fields = { personId: String(personId), intent: "replied", eventId: "evt-same", postUrl: "https://x.com/ada/status/99", draftText: "hi" };
    const first = applyPersonTap(db, fields, outbox);
    const second = applyPersonTap(db, fields, outbox);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal("duplicate" in second && second.duplicate, true);
    const lines = fs.readFileSync(outbox, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).event_id, "evt-same");
  } finally {
    db.close();
  }
});

test("Stuart's two suggestion sets for one tweet keep only the last set", () => {
  const db = tempDb();
  try {
    const tweet = {
      tweet_id: "2121044696893989029",
      url: "https://x.com/stuartunderdog/status/2121044696893989029",
      author_handle: "stuartunderdog",
      author_name: "Stuart",
      text: "The post Stuart wrote.",
    };
    const set = (prefix: string) => [1, 2, 3, 4, 5].map((n) => ({
      variation: n,
      n,
      label: `V${n}`,
      text: `${prefix} ${n}`,
      reply_target: tweet,
    }));
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      people: [{
        handle: "@stuartunderdog",
        display_name: "Stuart",
        queue: "new_today",
        exchanges: [],
        next_draft: { kind: "public_reply", text: "Next from the feed", label: "Next step", reply_target: tweet },
        suggestions: [
          { source: "growth_list", kind: "new_person", post_url: tweet.url, drafts: set("old") },
          { source: "growth_list", kind: "new_person", post_url: tweet.url, drafts: set("new") },
          { source: "growth_list", kind: "new_person", post_url: "https://x.com/stuartunderdog/status/300", drafts: [{ variation: 1, n: 1, label: "V1", text: "Other post", reply_target: { ...tweet, tweet_id: "300", url: "https://x.com/stuartunderdog/status/300" } }] },
        ],
      }],
    }), new Date("2026-11-15T13:40:00+05:30"));
    const card = queueDeck(db, "new_today").cards.find((item) => item.handle === "stuartunderdog");
    assert.ok(card);
    const same = card.groups.find((group) => group.key === "2121044696893989029");
    assert.ok(same);
    assert.equal(same.drafts[0].text, "Next from the feed");
    assert.deepEqual(same.drafts.slice(1).map((draft) => draft.text), ["new 1", "new 2", "new 3", "new 4", "new 5"]);
    assert.equal(same.drafts.some((draft) => draft.text.startsWith("old")), false);
    assert.equal(card.groups.some((group) => group.key === "300"), true);
  } finally {
    db.close();
  }
});
