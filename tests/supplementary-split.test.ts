import test from "node:test";
import assert from "node:assert/strict";
import { checkV3, dropSupplementary, excerptKey, type SentV3 } from "../lib/study-v3-result";

// Synthetic fixtures only. No founder material.
const page = "11111111-2222-4333-8444-555555555555";
const notionId = "notion:" + page;
const notionUrl = "https://www.notion.so/" + page.replaceAll("-", "");
const origin = "https://x.com/sample_author/status/1234567890";
const passage = `Sample Author, quoted post. ${origin}\n"Small steps compound."`;
const creatorText = "Don’t   wait for permission.\nShip “today”.\n\nThen ask a reader.";
const sent: SentV3 = {
  format: "short_post", creator: "sample_creator", post_id: "1043", founder: ["journal:3"],
  notion: [{id: notionId, r: "x", text: passage}], creatorEvidence: [creatorText],
};
const quoteRef = {id: notionId, label: "Sample Author, quoted post", url: notionUrl, use: "background", origin_url: origin};
const good = {n: 1, job: "open", device: "imperative", creator_line: "Then ask a reader.", draft_line: "Ask one reader."};
function result(over: Record<string, unknown> = {}) {
  return {
    generated_at: "2026-12-01T00:00:00.000Z", v: 3, status: "ok", draft_format: "short_post", pattern: "Imperative",
    sample: "As @sample_author wrote: \"Small steps compound.\" Ask one reader today.", sources: ["journal:3"], refs: [quoteRef],
    insight: {insight: "Angle", why_it_matters: "Reason", different: "Departure", by: ["journal:3"]},
    context: {theme: "", topic: "Steps", theme_source: "none", notion_failed: []},
    moves: [good], claims: [{text: "Small steps compound, in the quoted author's view.", type: "framing", by: [notionId]}], dropped: [],
    ...over,
  } as Record<string, unknown>;
}
// The same order acceptWriteSample uses: drop supplementary items, then run the essential checks.
function accept(raw: Record<string, unknown>) {
  const notes = dropSupplementary(raw, sent);
  return {notes, reason: checkV3(raw, sent)};
}

test("a valid synthetic result passes with nothing dropped", () => {
  const raw = result();
  assert.deepEqual(accept(raw), {notes: [], reason: ""});
  assert.equal(raw.acc_supplementary, undefined);
});

test("a creator_line that is not an excerpt is dropped and the draft is kept", () => {
  const bad = {n: 2, job: "reframe", device: "reframe", creator_line: "Permission is discovered by shipping.", draft_line: "x"};
  const raw = result({moves: [good, bad]});
  const before = String(raw.sample);
  assert.match(checkV3(result({moves: [good, bad]}), sent), /missing from the selected example/);
  const {notes, reason} = accept(raw);
  assert.equal(reason, "");
  assert.equal(raw.sample, before);
  assert.deepEqual(raw.moves, [good]);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /1 move omitted/);
  assert.deepEqual((raw.acc_supplementary as {removed: {moves: unknown[]}}).removed.moves, [bad]);
});

test("a misquote inside the draft still fails after supplementary items are dropped", () => {
  const raw = result({sample: "As @sample_author wrote: \"Big steps compound.\" Ask one reader today.",
    moves: [good, {...good, n: 2, creator_line: "Not in the example."}]});
  const {notes, reason} = accept(raw);
  assert.equal(notes.length, 1);
  assert.match(reason, /quotation or credited author does not match/);
});

test("an unsupported attribution still fails after supplementary items are dropped", () => {
  const raw = result({claims: [{text: "The audience doubled.", type: "fact", by: [notionId]}],
    moves: [{...good, creator_line: "Not in the example."}]});
  const {notes, reason} = accept(raw);
  assert.equal(notes.length, 1);
  assert.match(reason, /claims\[0\] \(fact\) by notion:.* is not supported/);
  const wrongRef = accept(result({refs: [{...quoteRef, url: "https://www.notion.so/unrelated"}]}));
  assert.match(wrongRef.reason, /Notion URL/);
});

test("whitespace, line breaks and curly quotes are tolerated in creator_line", () => {
  const typographic = {...good, creator_line: "Don't wait for permission. Ship \"today\"."};
  assert.equal(excerptKey("Don’t   wait\n“x”"), excerptKey("Don't wait \"x\""));
  const raw = result({moves: [typographic]});
  assert.deepEqual(accept(raw), {notes: [], reason: ""});
  assert.deepEqual(raw.moves, [typographic]);
});

test("changed words in creator_line still fail the excerpt match", () => {
  const changed = {...good, creator_line: "Don't wait for approval. Ship \"today\"."};
  assert.match(checkV3(result({moves: [changed]}), sent), /missing from the selected example/);
  const raw = result({moves: [changed]});
  const {notes, reason} = accept(raw);
  assert.equal(reason, "");
  assert.deepEqual(raw.moves, []);
  assert.match(notes[0], /1 move omitted/);
});

test("missing, empty, or null moves and creator lines do not reject a valid draft", () => {
  for (const moves of [undefined, null, []] as const) {
    const raw = result({moves});
    const before = String(raw.sample);
    const {notes, reason} = accept(raw);
    assert.equal(reason, "", JSON.stringify(moves));
    assert.equal(raw.sample, before);
    assert.deepEqual(raw.moves, []);
    assert.match(notes.join(" "), /Moves omitted/);
  }
  const blank = {n: 1, job: "open", device: "imperative", draft_line: "Ask one reader."};
  const raw = result({moves: [blank, {...blank, creator_line: null}]});
  const {notes, reason} = accept(raw);
  assert.equal(reason, "");
  assert.equal(raw.sample, "As @sample_author wrote: \"Small steps compound.\" Ask one reader today.");
  assert.deepEqual(raw.moves, []);
  assert.match(notes[0], /2 moves omitted/);
});

const dimensions = ["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions"];
const review = Object.fromEntries(dimensions.map(key => [key, "pass"]));
const analysis = {opening:"Direct question", sentence_form:"Commands", sequence:["Ask","Listen"], closing:"An implication", essential:["Order"], flexible:[] as string[]};
const marker = {v:1 as const, scope:"sequence" as const, evidence_rev:"00419828-8eed-485b-b576-8a1fd8d1e012", members:["700","702"]};
const editorialSent: SentV3 = {...sent, controls:{version:1, source:"journal", editorial:marker}};
function editorialResult(pattern: unknown) {
  const editorial: Record<string, unknown> = {...marker, review};
  if (pattern !== undefined) editorial.pattern = pattern;
  return result({
    controls_version: 1,
    insight: {insight:"Angle", why_it_matters:"Reason", different:"Departure", by:["journal:3"], steps:["Ask","Listen"], payoff:"A next step."},
    editorial,
  });
}
function acceptEditorial(raw: Record<string, unknown>) {
  const notes = dropSupplementary(raw, editorialSent);
  return {notes, reason: checkV3(raw, editorialSent)};
}

test("missing, empty, or null structural analysis is omitted and the draft is kept", () => {
  const kept = acceptEditorial(editorialResult(analysis));
  assert.equal(kept.reason, "");
  assert.equal(kept.notes.some(note => /Pattern analysis/.test(note)), false);
  for (const pattern of [undefined, null, "", {}]) {
    const raw = editorialResult(pattern);
    const {notes, reason} = acceptEditorial(raw);
    assert.equal(reason, "", JSON.stringify(pattern));
    assert.equal((raw.editorial as {pattern?: unknown}).pattern, undefined);
    assert.match(notes.join(" "), /Pattern analysis omitted/);
  }
});

test("missing claims, a fact without attribution, and a mismatched quotation still reject", () => {
  assert.match(accept(result({claims: undefined})).reason, /incompatible writer response/);
  assert.match(accept(result({claims: null})).reason, /incompatible writer response/);
  assert.match(accept(result({claims: [{text: "The audience doubled.", type: "fact", by: []}]})).reason, /needs a supporting id/);
  assert.match(accept(result({claims: [{text: "The audience doubled.", type: "fact"}]})).reason, /needs text, a type, and a by array/);
  const misquote = accept(result({sample: "As @sample_author wrote: \"Big steps compound.\" Ask one reader today."}));
  assert.equal(misquote.notes.length, 0);
  assert.match(misquote.reason, /quotation or credited author does not match/);
});
