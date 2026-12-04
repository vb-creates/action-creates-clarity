import assert from "node:assert/strict";
import test from "node:test";
import {
  applyExchange,
  assetTemplate,
  inviteDraft,
  logPublicTouch,
  markDay1Sent,
  markDay4Sent,
  markInvited,
  markSubscribed,
  nextAction,
  optOut,
  pick,
  saveEngagement,
  setNewsletterTopic,
  theyReplied,
} from "../lib/cadence";
import { engagePerson, ensurePersonDrafts, importCandidates, listAssets, listDue, loadCadence, markAssetSent, pastePost, pickCandidate, recordExchange } from "../lib/cadence-store";
import { istDate, shiftDay } from "../lib/ist";
import { tempDb } from "./helpers";

const today = "2026-11-15";

test("one side stays Engaging, and either order of a back-and-forth sets Day 1 for the next day", () => {
  const vbOnly = applyExchange(pick(), "vb", true, false, today);
  assert.equal(vbOnly.stage, "engaging");
  assert.equal(vbOnly.day1Due, "");
  assert.equal(nextAction(vbOnly, vbOnly.nextPublicOn)?.kind, "public_touch");
  assert.equal(nextAction(vbOnly, today)?.kind, undefined);
  const themOnly = applyExchange(pick(), "them", false, true, today);
  assert.equal(themOnly.stage, "engaging");
  assert.equal(themOnly.day1Due, "");
  assert.equal(nextAction(themOnly, today)?.kind === "day1", false);

  const vbThenThem = applyExchange(vbOnly, "them", true, true, today);
  assert.equal(vbThenThem.stage, "dm");
  assert.equal(vbThenThem.day1Due, shiftDay(today, 1));
  const themThenVb = applyExchange(themOnly, "vb", true, true, today);
  assert.equal(themThenVb.stage, "dm");
  assert.equal(themThenVb.day1Due, shiftDay(today, 1));
});

test("no engagement becomes dormant after the first reply and two more touches", () => {
  let state = pick();
  state = logPublicTouch(state, today);
  assert.equal(state.status, "active");
  assert.equal(state.nextPublicOn, shiftDay(today, 3));
  state = logPublicTouch(state, state.nextPublicOn);
  assert.equal(state.publicTouches, 2);
  state = logPublicTouch(state, state.nextPublicOn);
  assert.equal(state.publicTouches, 3);
  assert.equal(state.status, "dormant");
  assert.equal(nextAction(state, shiftDay(today, 9)), null);
});

test("engagement schedules day 1 and day 4, and both sends without a reply go dormant", () => {
  let state = saveEngagement(pick(), today);
  assert.equal(state.day1Due, shiftDay(today, 1));
  assert.equal(state.day4Due, shiftDay(today, 4));
  assert.equal(nextAction(state, state.day1Due)?.kind, "day1");
  state = markDay1Sent(state, state.day1Due);
  assert.equal(state.status, "active");
  assert.equal(nextAction(state, state.day4Due)?.kind, "day4");
  state = markDay4Sent(state, state.day4Due);
  assert.equal(state.status, "dormant");
  assert.equal(nextAction(state, state.day4Due), null);
});

test("a reply at day 1 or day 4 moves to in conversation and does not go dormant", () => {
  const engaged = saveEngagement(pick(), today);
  const atDay1 = theyReplied(markDay1Sent(engaged, engaged.day1Due), engaged.day1Due);
  assert.equal(atDay1.status, "in_conversation");
  assert.equal(markDay4Sent(atDay1, engaged.day4Due).status, "in_conversation");

  const sentBoth = markDay4Sent(markDay1Sent(engaged, engaged.day1Due), engaged.day4Due);
  assert.equal(sentBoth.status, "dormant");
  assert.equal(theyReplied(sentBoth, engaged.day4Due).status, "in_conversation");
});

test("opt-out stops the cadence at every stage", () => {
  const stages = [
    pick(),
    logPublicTouch(pick(), today),
    saveEngagement(pick(), today),
    theyReplied(saveEngagement(pick(), today), today),
    markInvited(setNewsletterTopic(theyReplied(saveEngagement(pick(), today), today), true)),
  ];
  for (const stage of stages) {
    const stopped = optOut(stage);
    assert.equal(stopped.status, "opt_out");
    assert.equal(nextAction(stopped, today), null);
    assert.equal(logPublicTouch(stopped, today).status, "opt_out");
    assert.equal(markDay1Sent(stopped, today).status, "opt_out");
    assert.equal(theyReplied(stopped, today).status, "opt_out");
    assert.equal(markInvited(stopped).status, "opt_out");
  }
});

test("the newsletter invite appears only when the conversation toggle is on", () => {
  const talking = theyReplied(saveEngagement(pick(), today), today);
  assert.equal(nextAction(talking, today)?.kind, "conversation");
  assert.equal(markInvited(talking).status, "in_conversation");
  const earned = setNewsletterTopic(talking, true);
  assert.equal(nextAction(earned, today)?.kind, "invite");
  assert.equal(inviteDraft("", "").text, "I write about  — would you like the link?");
  assert.equal(inviteDraft("", "").link, "");
  const invited = markInvited(earned);
  assert.equal(invited.status, "invited");
  assert.equal(nextAction(invited, today), null);
  assert.equal(markSubscribed(invited).status, "subscribed");
  assert.notEqual(earned.day1Due, "");
  assert.equal(nextAction(earned, "2026-01-01")?.kind, "invite");
});

test("templates use saved context and leave missing context out", () => {
  const text = assetTemplate("Positioning fix", { what: "Writes a newsletter", interests: "", goals: "", notes: "" });
  assert.match(text, /Writes a newsletter/);
  assert.doesNotMatch(text, /Interests:/);
  assert.doesNotMatch(text, /Current goals:/);
  assert.match(text, /Positioning fix/);
});

test("imported candidates can be picked, and a pasted post keeps only returned fields", async () => {
  const db = tempDb();
  try {
    const count = importCandidates(db, JSON.stringify({
      candidates: [{ handle: "ada", name: "Ada", post_url: "https://x.com/ada/status/1", post_text: "A real post", why: "Fits the niche" }],
    }));
    assert.equal(count, 1);
    const personId = pickCandidate(db, 1, new Date("2026-11-15T08:00:00+05:30"));
    const due = listDue(db, "2026-11-15");
    assert.equal(due[0]?.kind, "public_touch");
    assert.equal(due[0]?.personId, personId);
    const pasted = await pastePost(db, "https://x.com/Someone/status/55", async (url) => {
      const href = String(url);
      if (href.includes("oembed")) return new Response("no", { status: 404 });
      return new Response(JSON.stringify({
        text: "Only this sentence.",
        created_at: "Sat Nov 15 02:00:00 +0000 2026",
        user: { name: "Someone", screen_name: "Someone" },
      }), { status: 200 });
    });
    assert.equal(pasted.postText, "Only this sentence.");
    assert.equal(pasted.name, "Someone");
    assert.equal(pasted.why, "");
    assert.equal(pasted.postedAt, "Sat Nov 15 02:00:00 +0000 2026");
  } finally {
    db.close();
  }
});

test("marking both day assets sent without a reply stores dormant", () => {
  const db = tempDb();
  try {
    importCandidates(db, JSON.stringify({ candidates: [{ handle: "mina", name: "Mina", post_url: "", post_text: "Hello", why: "" }] }));
    const personId = pickCandidate(db, 1, new Date(`${today}T08:00:00+05:30`));
    engagePerson(db, personId, { what: "Builds", interests: "", goals: "", notes: "", sourceUrl: "", screenshotPath: "" });
    recordExchange(db, personId, { side: "vb", date: today, link: "https://x.com/vb/status/1" }, new Date(`${today}T09:00:00+05:30`));
    recordExchange(db, personId, { side: "them", date: today, link: "https://x.com/mina/status/2" }, new Date(`${today}T09:00:00+05:30`));
    ensurePersonDrafts(db, personId);
    const assets = listAssets(db, personId);
    const day1 = assets.find((asset) => asset.day === "day1");
    const day4 = assets.find((asset) => asset.day === "day4");
    assert.ok(day1 && day4);
    assert.match(day1.body, /Builds/);
    assert.doesNotMatch(day1.body, /Interests:/);
    assert.match(day1.dmText, /Thought it would help/);
    markAssetSent(db, day1.id, shiftDay(today, 1));
    assert.equal(loadCadence(db, personId)?.status, "active");
    markAssetSent(db, day4.id, shiftDay(today, 4));
    assert.equal(loadCadence(db, personId)?.status, "dormant");
    assert.equal(listDue(db, istDate(new Date("2026-11-20T08:00:00+05:30"))).length, 0);
  } finally {
    db.close();
  }
});
