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
import { get, run } from "../lib/sql";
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

test("Sansser's real feed row shows next_draft and four suggestion links, and a matching hash still applies them", () => {
  const raw = fs.readFileSync("tests/fixtures/sansser-feed.json", "utf8");
  const db = tempDb();
  try {
    const first = syncPeopleJson(db, raw, now);
    assert.equal(first.new, 1);
    const person = listNetworking(db).find((item) => item.handle === "heysansser");
    assert.ok(person);
    assert.equal(person?.drafts.length, 5);
    assert.equal(person?.starters.length, 0);
    assert.match(person?.drafts[0].text || "", /best and worst rows only makes sense/);
    assert.match(person?.drafts[0].href || "", /in_reply_to=2121820025267069034/);
    assert.match(person?.postUrl || "", /2121820025267069034/);
    const links = [
      "https://x.com/intent/post?in_reply_to=2121820025267069034&text=best%20and%20worst%20rows%20only%20is%20the%20bit%20i%27ll%20take.%20the%20middle%20rows%20don%27t%20teach%20it%20much",
      "https://x.com/intent/post?in_reply_to=2121820025267069034&text=keep%20it%20plain%20is%20right.%20views%2C%20profile%20clicks%2C%20follows.%20if%20a%20row%20can%27t%20show%20why%20it%20won%2C%20the%20bot%20shouldn%27t%20plan%20off%20it",
      "https://x.com/intent/post?in_reply_to=2121820025267069034&text=gonna%20try%20this.%20i%27d%20add%20one%20column%20for%20what%20kind%20of%20post%20it%20was%2C%20so%20it%20learns%20the%20format%20and%20not%20just%20the%20number",
      "https://x.com/intent/post?in_reply_to=2121820025267069034&text=follows%20is%20the%20column%20i%20care%20about%20most.%20that%27s%20the%20number%20that%20says%20the%20post%20actually%20did%20something",
    ];
    links.forEach((link, index) => assert.equal(person?.drafts[index + 1].href, link));
    const html = renderToStaticMarkup(createElement(NetworkingCard, { person: person!, returnTo: "/people?stage=engaging" }));
    assert.equal((html.match(/Reply on X/g) || []).length, 5);
    assert.doesNotMatch(html, /Mark stage|Snooze|Follow on X|<select|class="avatar"/);

    const id = person!.id;
    run(db, "DELETE FROM cadence_drafts WHERE person_id = ?", [id]);
    const again = syncPeopleJson(db, raw, now);
    assert.equal(again.new, 0);
    assert.equal(again.updated, 0);
    assert.equal(again.unchanged, 1);
    const restored = listNetworking(db).find((item) => item.handle === "heysansser");
    assert.equal(restored?.drafts.length, 5);

    const sent = confirmReplied(db, id, restored!.drafts[0].postUrl, now, restored!.drafts[0].text, restored!.drafts[0].id);
    assert.equal(sent.stage, "dm");
    assert.equal(sent.day1SentOn, "");
    assert.match(String(get(db, "SELECT note FROM cadence_exchanges WHERE person_id = ? AND side = 'vb'", [id])?.note), /best and worst rows only makes sense/);
    assert.ok(String(get(db, "SELECT used_on FROM cadence_drafts WHERE id = ?", [restored!.drafts[0].id])?.used_on));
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
