import assert from "node:assert/strict";
import test from "node:test";
import { createHandoff, finishHandoff, listPending } from "../lib/handoff";
import { ensureSlots } from "../lib/posts";
import { run, setSetting } from "../lib/sql";
import { replyIntent } from "../lib/xguard";
import { tempDb } from "./helpers";

const now = new Date("2026-11-08T10:00:00+05:30");

test("a sign-in handoff waits until X is connected, then continues", async () => {
  const db = tempDb();
  try {
    const handoff = createHandoff(db, {
      kind: "x_sign_in",
      instruction: "Sign in to X, then come back.",
      buttonLabel: "Sign in to X",
      openUrl: "/api/x/start?from=onboarding",
      resumePath: "/onboarding",
      checkKind: "x_oauth",
      context: { onboarding: "1", step: "0" },
    }, now);
    const waiting = await finishHandoff(db, handoff.id, { now });
    assert.equal(waiting.done, false);
    assert.match(waiting.message, /isn't connected/);
    assert.equal(listPending(db)[0].instruction, "Sign in to X, then come back.");
    setSetting(db, "x_access_token", "token");
    const done = await finishHandoff(db, handoff.id, { now });
    assert.equal(done.done, true);
    assert.equal(done.resumePath, "/onboarding");
    assert.equal(listPending(db).length, 0);
  } finally {
    db.close();
  }
});

test("I'm done finds the post on X, and stays put when it is missing", async () => {
  const db = tempDb();
  try {
    const slot = ensureSlots(db, now)[0];
    setSetting(db, "x_access_token", "token");
    setSetting(db, "x_user_id", "42");
    const text = "The check-in has to be the source of the posts.";
    run(db, "UPDATE post_slots SET draft = ?, final_text = ?, status = 'opened' WHERE id = ?", [text, text, slot.id]);
    const handoff = createHandoff(db, {
      kind: "post",
      instruction: "Post it on X, then come back.",
      buttonLabel: "Open X",
      openUrl: replyIntent(text, "99").replace("in_reply_to=99", "x=1"),
      resumePath: "/posts",
      checkKind: "x_post",
      context: { slotId: String(slot.id), text },
    }, now);
    const missing = await finishHandoff(db, handoff.id, {
      now,
      fetchImpl: async () => new Response(JSON.stringify({ data: [{ text: "Something else entirely." }] }), { status: 200 }),
    });
    assert.equal(missing.done, false);
    assert.match(missing.message, /isn't on X yet/);
    const found = await finishHandoff(db, handoff.id, {
      now,
      fetchImpl: async () => new Response(JSON.stringify({ data: [{ text }] }), { status: 200 }),
    });
    assert.equal(found.done, true);
    assert.equal(found.resumePath, "/posts");
    const saved = ensureSlots(db, now).find((item) => item.id === slot.id);
    assert.equal(saved?.status, "published");
  } finally {
    db.close();
  }
});

test("follow is prepared as a handoff and does not call X", async () => {
  const db = tempDb();
  try {
    const handoff = createHandoff(db, {
      kind: "follow",
      instruction: "Open @leilashah on X, then come back.",
      buttonLabel: "Open profile",
      openUrl: "https://x.com/leilashah",
      resumePath: "/discover",
      checkKind: "none",
    }, now);
    assert.equal(new URL(handoff.openUrl).pathname, "/leilashah");
    const done = await finishHandoff(db, handoff.id, {
      now,
      fetchImpl: async () => {
        throw new Error("should not call X");
      },
    });
    assert.equal(done.done, true);
    assert.equal(done.resumePath, "/discover");
  } finally {
    db.close();
  }
});
