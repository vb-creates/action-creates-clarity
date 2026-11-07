import assert from "node:assert/strict";
import test from "node:test";
import { getProfile, listInteractions, listPeople, saveProfile } from "../lib/db";
import { addManualPost } from "../lib/discover";
import { draftFollowUp, draftPost, draftReplies, getToday, markReplied, publishPost, savePerson } from "../lib/engage";
import { manualAi, profileInput, tempDb, fakeAi } from "./helpers";

const now = new Date(2026, 10, 7, 12, 0, 0);

test("fresh database runs setup, manual discover, mocked replies, people, and today", async () => {
  const db = tempDb();
  try {
    assert.equal(getProfile(db).whoHelp, "");
    assert.equal(listPeople(db).length, 0);

    saveProfile(db, profileInput);

    const open = await addManualPost(db, manualAi, {
      url: "https://x.com/sam_builds/status/1842000000000000002",
      text: "How are solo founders finding customers without ads?",
      name: "Sam Builds",
      handle: "sam_builds",
    }, now);

    const target = await addManualPost(db, manualAi, {
      url: "https://twitter.com/adafounder/status/1842000000000000001?s=20",
      text: "I have posted every day for 90 days about my productized service and still have no customers.",
      name: "Ada Founder",
      handle: "",
    }, now);

    assert.equal(target.authorHandle, "adafounder");
    assert.equal(target.url, "https://x.com/adafounder/status/1842000000000000001");
    assert.match(target.why, /productized service/);

    let called = false;
    const manual = await draftReplies(db, {
      configured: false,
      model: "",
      async complete() {
        called = true;
        return "";
      },
    }, target.id);
    assert.equal(manual.mode, "manual");
    assert.equal(called, false);

    let prompt = "";
    const drafted = await draftReplies(db, fakeAi((messages) => {
      prompt = messages.map((message) => message.content).join("\n");
      return JSON.stringify({
        replies: [
          "Ninety days of posts is a lot of work. The buyers are usually already describing the mess in public.",
          "The writing is probably fine. Which conversation this week already named the problem your service fixes?",
          "Posting more is the long way around. One specific reply beats another announcement.",
        ],
      });
    }), target.id);

    assert.equal(drafted.replies.length, 3);
    assert.match(prompt, /Do not pitch/);
    assert.match(prompt, /adafounder/);

    const { person } = markReplied(db, target.id, drafted.replies[0], now);
    assert.equal(person.handle, "adafounder");
    assert.equal(person.status, "talking");
    assert.equal(person.nextFollowUp, "2026-11-10");
    assert.equal(person.profileUrl, "https://x.com/adafounder");

    const interactions = listInteractions(db, person.id);
    assert.equal(interactions.length, 1);
    assert.equal(interactions[0].kind, "reply");
    assert.equal(interactions[0].body, drafted.replies[0]);

    const today = getToday(db, now);
    assert.ok(today.toReply.some((item) => item.id === open.id));
    assert.equal(today.toReply.some((item) => item.id === target.id), false);
    assert.ok(today.followUps.some((item) => item.handle === "adafounder"));
    assert.ok(today.ideas.some((item) => item.conversationId === target.id));

    const dm = await draftFollowUp(db, fakeAi((messages) => {
      assert.match(messages.map((message) => message.content).join("\n"), /Do not pitch/);
      assert.match(messages.map((message) => message.content).join("\n"), /Ninety days/);
      return JSON.stringify({ dm: "Still thinking about the ninety days of posts. What have you tried besides publishing?" });
    }), person.id);
    assert.match(dm.dm, /ninety days/);

    const idea = today.ideas.find((item) => item.conversationId === open.id);
    assert.ok(idea);
    const post = await draftPost(db, fakeAi(() => JSON.stringify({
      post: "Finding customers got easier when I stopped announcing and started answering.",
    })), idea!.id);
    assert.match(post.draft, /Finding customers/);
    publishPost(db, idea!.id, post.draft, "https://x.com/me/status/99");
    const after = getToday(db, now);
    assert.equal(after.ideas.some((item) => item.id === idea!.id), false);
  } finally {
    db.close();
  }
});

test("a second reply updates the same person and keeps a later status", async () => {
  const db = tempDb();
  try {
    saveProfile(db, profileInput);
    const first = await addManualPost(db, manualAi, {
      url: "https://x.com/adafounder/status/1",
      text: "Finding customers is the hard part.",
      name: "Ada Founder",
    }, now);
    const created = markReplied(db, first.id, "Reply one.", now).person;
    savePerson(db, created.id, {
      name: "Ada Founder",
      handle: "adafounder",
      notes: "Met in a thread.",
      tags: "podcast, warm",
      status: "warm",
      nextFollowUp: "2026-12-01",
    });

    const second = await addManualPost(db, manualAi, {
      url: "https://x.com/AdaFounder/status/2",
      text: "Still looking for a productized service.",
      name: "Ada",
    }, now);
    const updated = markReplied(db, second.id, "Reply two.", now).person;

    assert.equal(updated.id, created.id);
    assert.equal(listPeople(db).length, 1);
    assert.equal(updated.status, "warm");
    assert.equal(updated.nextFollowUp, "2026-12-01");
    assert.equal(listInteractions(db, updated.id).length, 2);
    assert.deepEqual(updated.tags, ["podcast", "warm"]);
  } finally {
    db.close();
  }
});
