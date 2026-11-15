import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { NetworkingCard } from "../components/networking-card";
import { dmComposeUrl } from "../lib/cadence";
import { confirmReplied } from "../lib/cadence-store";
import { createPerson } from "../lib/db";
import { currentDraft, listDraftHistory, parseNextDraft, replyStarters } from "../lib/feed-draft";
import { syncPeopleJson } from "../lib/import-people";
import { listNetworking } from "../lib/networking";
import { get } from "../lib/sql";
import { replyIntent } from "../lib/xguard";
import { tempDb } from "./helpers";

const now = new Date("2026-11-15T11:00:00+05:30");

test("reply and DM links encode the draft text", () => {
  const reply = replyIntent("Say this & that", "99");
  const replyUrl = new URL(reply);
  assert.equal(replyUrl.origin + replyUrl.pathname, "https://x.com/intent/post");
  assert.equal(replyUrl.searchParams.get("in_reply_to"), "99");
  assert.equal(replyUrl.searchParams.get("text"), "Say this & that");
  assert.match(reply, /text=Say\+this\+%26\+that/);

  const dm = dmComposeUrl("ada", "42", "Hello & there");
  const dmUrl = new URL(dm);
  assert.equal(dmUrl.origin + dmUrl.pathname, "https://x.com/messages/compose");
  assert.equal(dmUrl.searchParams.get("recipient_id"), "42");
  assert.equal(dmUrl.searchParams.get("text"), "Hello & there");
  assert.match(dm, /%26/);
  assert.equal(dmComposeUrl("ada", "", "Hello"), "https://x.com/ada");
});

test("people list is the cadence, and the card has no manual stage control", () => {
  const db = tempDb();
  try {
    for (let index = 0; index < 5; index += 1) createPerson(db, { name: `Old ${index}`, handle: `olddiscover${index}` }, now);
    syncPeopleJson(db, feed(draft("Say this & that", "2026-11-15T10:00:00+05:30")), now);
    const people = listNetworking(db);
    assert.equal(people.length, 1);
    assert.equal(people[0].handle, "ada");
    assert.equal(people.some((person) => person.handle.startsWith("olddiscover")), false);
    assert.equal(people[0].starters.length, 0);
    assert.equal(people[0].primaryLabel, "Reply on X");
    assert.match(people[0].primaryHref, /in_reply_to=99/);
    assert.match(people[0].primaryHref, /%26/);

    const html = renderToStaticMarkup(createElement(NetworkingCard, { person: people[0], returnTo: "/people" }));
    assert.match(html, /Reply on X/);
    assert.match(html, /I replied/);
    assert.match(html, /https:\/\/x.com\/ada\/status\/99/);
    assert.doesNotMatch(html, /Mark stage|Snooze|Follow on X|<select/);
    assert.doesNotMatch(html, /<details/);

    const page = fs.readFileSync("app/people/page.tsx", "utf8");
    assert.match(page, /listNetworking/);
    assert.doesNotMatch(page, /Mark stage|Snooze|Follow on X|listPeople/);
    const personPage = fs.readFileSync("app/people/[id]/page.tsx", "utf8");
    assert.doesNotMatch(personPage, /Mark stage|<select/);
  } finally {
    db.close();
  }
});

test("a newer unused draft replaces the old one, and a used draft stays used", () => {
  const db = tempDb();
  try {
    const first = syncPeopleJson(db, feed(draft("Keep the invoicing page.", "2026-11-15T10:00:00+05:30")), now);
    assert.equal(first.new, 1);
    const id = Number(get(db, "SELECT id FROM people WHERE handle = 'ada'")?.id);
    assert.equal(currentDraft(db, id)?.text, "Keep the invoicing page.");
    assert.equal(get(db, "SELECT stage FROM cadence WHERE person_id = ?", [id])?.stage, "engaging");

    syncPeopleJson(db, feed(draft("Keep the invoicing page. Add the date.", "2026-11-15T10:30:00+05:30")), now);
    assert.equal(currentDraft(db, id)?.text, "Keep the invoicing page. Add the date.");
    assert.equal(listDraftHistory(db, id).length, 2);

    const advanced = confirmReplied(db, id, "https://x.com/VaibhavCreates/status/5", now);
    assert.equal(advanced.stage, "dm");
    assert.ok(advanced.day1Due);
    assert.equal(advanced.day1SentOn, "");
    assert.ok(currentDraft(db, id)?.usedOn);

    syncPeopleJson(db, feed(draft("This newer line must not come back.", "2026-11-15T11:00:00+05:30")), now);
    assert.equal(listDraftHistory(db, id).length, 2);
    assert.equal(currentDraft(db, id)?.text, "Keep the invoicing page. Add the date.");
    assert.ok(currentDraft(db, id)?.usedOn);

    const sent = confirmReplied(db, id, "", now);
    assert.equal(sent.day1SentOn, "2026-11-15");
  } finally {
    db.close();
  }
});

test("a dm draft opens compose with the text filled in", () => {
  const db = tempDb();
  try {
    syncPeopleJson(db, feed({
      kind: "dm",
      text: "Hello & there",
      reply_to_url: "",
      reply_to_tweet_id: "",
      drafted_at: "2026-11-15T10:00:00+05:30",
      drafted_by: "content_writer",
    }), now);
    const person = listNetworking(db)[0];
    assert.equal(person.primaryLabel, "Open DM on X");
    assert.equal(person.showCopy, true);
    assert.equal(person.starters.length, 0);
    const url = new URL(person.primaryHref);
    assert.equal(url.searchParams.get("recipient_id"), "42");
    assert.equal(url.searchParams.get("text"), "Hello & there");
  } finally {
    db.close();
  }
});

test("a string next_draft uses the latest them-side post, and starters quote only saved text", () => {
  const parsed = parseNextDraft("Short reply.", "https://x.com/ada/status/99");
  assert.equal(parsed?.kind, "public_reply");
  assert.equal(parsed?.replyToTweetId, "99");
  assert.equal(parsed?.replyToUrl, "https://x.com/ada/status/99");
  const starters = replyStarters("Shipped the invoicing page.", { what: "", interests: "", goals: "", notes: "" });
  assert.equal(starters.length, 4);
  assert.match(starters[0].starter, /Shipped the invoicing page/);
  assert.doesNotMatch(starters.map((item) => item.starter).join(" "), /Series A|customers|revenue/);

  const db = tempDb();
  try {
    syncPeopleJson(db, feed("Short reply."), now);
    const person = listNetworking(db)[0];
    assert.equal(person.draft, "Short reply.");
    assert.equal(person.starters.length, 0);
    assert.match(person.primaryHref, /in_reply_to=99/);
  } finally {
    db.close();
  }
});

function draft(text: string, draftedAt: string) {
  return {
    kind: "public_reply",
    text,
    reply_to_url: "https://x.com/ada/status/99",
    reply_to_tweet_id: "99",
    drafted_at: draftedAt,
    drafted_by: "reply_guy",
  };
}

function feed(nextDraft: unknown): string {
  return JSON.stringify({
    people: [{
      handle: "@ada",
      display_name: "Ada",
      x_user_id: "42",
      exchanges: [{ date: "2026-11-15T09:00:00+05:30", side: "them", type: "reply", link: "https://x.com/ada/status/99", note: "Shipped the invoicing page." }],
      dm_happened: false,
      next_draft: nextDraft,
    }],
  });
}
