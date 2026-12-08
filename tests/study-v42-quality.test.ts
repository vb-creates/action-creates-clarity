import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fixtures from "./fixtures/study-v4-parity.json";
import { parseWriteSample } from "../lib/feed-issues";
import { checkV3, contextFromBrief, v42BriefIssue, type V42Brief } from "../lib/study-v3-result";
import { isMasterStudyContract, masterStudyContract, PATTERN_FIRST_STUDY_CONTRACT, PATTERN_FIT_STUDY_CONTRACT } from "../lib/study-master-contract";
import { anchorListItems, proseRelistFires, qualityIssues, RELIST, scoreProseRelist, type QualityInput } from "../lib/study-v42-quality";
import { StudyWriteDetails } from "../components/study-write-details";

const V41_SHA = "10ff5f258fe0d71452b18821758afcb036d6a462356e399fc6ece858915e3e07";
const V42_SHA = "376c7e7751e585b1cc1cd1250b694b4912330c62db8d8a6b5529fb09b3de5d19";
const subject = "I've been thinking about what it means to keep a practice when nobody is counting.";
const failing = "one of the strangest feelings is watching your follower count climb and not knowing if a single person in it wants to hear more from you";
const good = `What would change if applause arrived before anyone asked to stay?

A quiet practice can matter before a crowd learns its name. The reader who never replies is still someone the work has not met. Trust grows from a second sentence that answers a real question.

Ask what the quiet ones would need before the next piece goes out.`;
const practical = `Start from the claim the long piece already proved.

1. Cut the sentence that only repeats the opening.
2. Give each remaining claim its own reply.
3. Leave the original post intact as the source.

The week then has several jobs instead of one smaller copy.`;
const observed = `The habit is visible before the point is.

- A daily page can still hide the decision.
- A busy week can still leave the reader guessing.
- A short note can carry the one distinction.

Notice which line would still make sense alone.`;

function baseQuality(sample: string, anchor: string): QualityInput {
  return {sample, idea_type: "practical", structure_type: "how_to_steps", subject: "A different subject about the work.", anchor, sourceTexts: [anchor], storySupported: false, dropped: [], deliveredKnowledge: [], usedKnowledge: [], usedOwnPosts: 1};
}

function candidate(structure: string, id = "post:3001", origin = "founder_winner") {
  return {id, origin, structure_type: structure, text: "Keep this move. It shows the turn the draft should borrow.", rank: 1, reach_vs_usual: 3};
}

function briefFor(idea: string, structure: string, sampleSubject = subject, extra: Partial<V42Brief> = {}): V42Brief {
  return {
    writer_contract: {id: PATTERN_FIT_STUDY_CONTRACT},
    idea_type: idea,
    anchor_post: "post:4242",
    pattern_candidates: [candidate(structure)],
    controls: {version: 1, source: "all", subject: {id: "subject:1", text: sampleSubject}},
    posts: [{id: "post:4242", text: "An anchor about a different practice."}],
    founder_sources: [{id: "journal:1", text: "A journal note about keeping a practice without counting applause."}],
    notion_sources: [],
    creator_text: "Keep the decision above the meeting transcript.",
    topic: sampleSubject,
    ...extra,
  };
}

function resultFor(sample: string, structure: string, patch: Record<string, unknown> = {}) {
  const id = "subject:1";
  const journal = "journal:1";
  return {
    v: 3, status: "ok", controls_version: 1, request_id: "00000000-0000-4000-8000-000000000499",
    generated_at: "2026-12-08T00:00:00.000Z", draft_format: "short_post", pattern: "Question", sample,
    sources: [id, journal],
    source_fit: [{id, why: "The subject sets the idea."}, {id: journal, why: "The journal develops the same practice."}],
    refs: [], claims: [], moves: [{n: 1, job: "Open with a question", device: "Question", creator_line: "Keep this move.", draft_line: "What would change?"}],
    dropped: [],
    context: {theme: "", topic: "Practice", theme_source: "founder_subject", notion_failed: []},
    creator_idea: {idea: "A practice can matter before it is counted.", why_it_works: "It turns attention back to the work.", technique: "A question then a distinction.", own_angle: "The quiet reader is still part of the practice."},
    pattern_ref: {id: "post:3001", origin: "founder_winner", structure_type: structure, idea_type: "reflective", why: "The question series fits this reflective idea because it opens a new angle."},
    ...patch,
  };
}

function judge(sample: string, idea: string, structure: string, sampleSubject = subject, briefPatch: Partial<V42Brief> = {}, resultPatch: Record<string, unknown> = {}) {
  const brief = briefFor(idea, structure, sampleSubject, briefPatch);
  const raw = resultFor(sample, structure, {pattern_ref: {id: "post:3001", origin: "founder_winner", structure_type: structure, idea_type: idea, why: "The question series fits this reflective idea because it opens a new angle."}, ...resultPatch});
  const wire = {v: 3, creator: "fixture_creator", post_id: "7654321", format: "short_post", ...brief};
  return checkV3(raw, contextFromBrief(wire as unknown as Record<string, unknown>));
}

test("v42 manifest matches instruction bytes", () => {
  const text = readFileSync("docs/study-master-content-contract-v4.2.md", "utf8");
  assert.equal(Buffer.byteLength(text), 17232);
  assert.equal(createHash("sha256").update(text).digest("hex"), V42_SHA);
  assert.equal(text.endsWith("\n"), true);
  assert.equal(text.includes("\r"), false);
});

test("v41 bytes untouched", () => {
  const text = readFileSync("docs/study-master-content-contract-v4.1.md", "utf8");
  assert.equal(createHash("sha256").update(text).digest("hex"), V41_SHA);
  assert.equal(masterStudyContract(PATTERN_FIRST_STUDY_CONTRACT).sha256, V41_SHA);
});

test("v42 registered and v4 plus v4.1 registrations unchanged", () => {
  assert.equal(isMasterStudyContract(PATTERN_FIT_STUDY_CONTRACT), true);
  assert.equal(masterStudyContract(PATTERN_FIT_STUDY_CONTRACT).sha256, V42_SHA);
  assert.equal(masterStudyContract("acc.study.writer.v4").sha256, fixtures.brief.writer_contract.sha256);
  assert.match(masterStudyContract(PATTERN_FIRST_STUDY_CONTRACT).instructions, /preserve the creator's essential rhetorical moves/u);
  assert.equal(isMasterStudyContract("acc.study.writer.v4"), true);
  assert.equal(isMasterStudyContract(PATTERN_FIRST_STUDY_CONTRACT), true);
});

test("B1 valid v4.2 brief passes the brief-only check", () => {
  assert.equal(v42BriefIssue(briefFor("reflective", "question_series")), "");
});

test("B2 missing idea_type is rejected before generation", () => {
  const brief = briefFor("reflective", "question_series");
  delete brief.idea_type;
  assert.match(v42BriefIssue(brief), /idea_type must be one of/u);
});

test("B3 a candidate with a bad id is rejected", () => {
  const brief = briefFor("reflective", "question_series", subject, {pattern_candidates: [{...candidate("question_series"), id: "winner:1"}]});
  assert.match(v42BriefIssue(brief), /pattern_candidates\[0\]\.id/u);
});

test("B4 an unknown structure is rejected", () => {
  const brief = briefFor("reflective", "question_series", subject, {pattern_candidates: [{...candidate("question_series"), structure_type: "thread"}]});
  assert.match(v42BriefIssue(brief), /structure_type is not a known structure/u);
});

test("B5 the receiver verifies the v4.2 contract hash", () => {
  const contract = masterStudyContract(PATTERN_FIT_STUDY_CONTRACT);
  assert.equal(contract.id, PATTERN_FIT_STUDY_CONTRACT);
  assert.equal(contract.sha256, V42_SHA);
  assert.equal(Buffer.byteLength(contract.instructions), 17232);
  assert.match(contract.instructions, /stack three or four sharp, concrete questions/u);
  assert.match(contract.instructions, /plain words instead of stiff phrasing/u);
  assert.match(contract.instructions, /does not introduce a second idea/u);
});

test("B6 parseBrief accepts a v4.2 result", () => {
  const parsed = parseWriteSample(JSON.stringify(resultFor(good, "question_series")));
  assert.ok(parsed);
  assert.equal(parsed.rawV3 && (parsed.rawV3 as {writer_contract?: {id?: string}}).writer_contract, undefined);
  assert.equal(v42BriefIssue(briefFor("reflective", "question_series")), "");
});

test("B7 the v4.2 instructions embed the pattern rules and not the v4.1 creator lock", () => {
  const instructions = masterStudyContract(PATTERN_FIT_STUDY_CONTRACT).instructions;
  assert.match(instructions, /Choose among the fitting patterns in `pattern_candidates`/u);
  assert.match(instructions, /Do not choose an outlier on reach alone/u);
  assert.match(instructions, /why that pattern serves this idea better than the other offered patterns/u);
  assert.match(instructions, /Return `pattern_ref:/u);
  assert.match(instructions, /two or three connected sources may develop that one point/u);
  assert.doesNotMatch(instructions, /preserve the creator's essential rhetorical moves/u);
  assert.doesNotMatch(instructions, /The selected example determines the idea and pattern/u);
});

test("R1 a good reflective draft on a founder winner pattern passes", () => {
  assert.equal(judge(good, "reflective", "question_series"), "");
});

test("R1b checkV3 accepts that reflective draft", () => {
  assert.equal(judge(good, "reflective", "question_series"), "");
});

test("R2 a product listicle pattern for a reflective idea fails", () => {
  assert.match(judge(good, "reflective", "product_listicle"), /product_listicle structure does not fit a reflective idea/u);
});

test("R3 a creator pattern without override_reason fails while a founder pattern fits", () => {
  const note = judge(good, "reflective", "perspective_shift", subject, {
    pattern_candidates: [candidate("question_series", "post:3001"), candidate("perspective_shift", "x:7654321", "creator")],
  }, {pattern_ref: {id: "x:7654321", origin: "creator", structure_type: "perspective_shift", idea_type: "reflective", why: "The creator pattern is familiar but this sentence explains the choice."}});
  assert.match(note, /override_reason/u);
});

test("R4 moves must quote the chosen pattern, not the creator example", () => {
  const note = judge(good, "reflective", "question_series", subject, {}, {
    moves: [{n: 1, job: "Open", device: "Statement", creator_line: "Keep the decision above the meeting transcript.", draft_line: "What would change?"}],
  });
  assert.match(note, /chosen pattern/u);
});

test("R5 the failing shape restates the subject in the opener", () => {
  const sample = `One of the strangest feelings is watching your follower count climb.

Signs:
- follower count climb
- single person wants

One of the strangest feelings is watching your follower count climb.`;
  const note = judge(sample, "reflective", "question_series", failing);
  assert.match(note, /opener_restates_subject/u);
});

test("R5b the failing shape closes by restating the opener", () => {
  const sample = `One of the strangest feelings is watching your follower count climb.

Signs:
- follower count climb
- single person wants

One of the strangest feelings is watching your follower count climb.`;
  assert.match(judge(sample, "reflective", "question_series", failing), /closer_restates_opener/u);
});

test("R5c the failing shape uses a bare list lead-in", () => {
  const sample = `One of the strangest feelings is watching your follower count climb.

Signs:
- follower count climb
- single person wants

One of the strangest feelings is watching your follower count climb.`;
  assert.match(judge(sample, "reflective", "question_series", failing), /list_leadin/u);
});

test("R5d the failing shape uses bullets on a reflective idea", () => {
  const sample = `One of the strangest feelings is watching your follower count climb.

Signs:
- follower count climb
- single person wants

One of the strangest feelings is watching your follower count climb.`;
  assert.match(judge(sample, "reflective", "question_series", failing), /bullets_on_reflective_idea/u);
});

test("R6 a You get lead-in fails", () => {
  const sample = `What would change if applause arrived before anyone asked to stay?

You get:
- a template
- a call

Ask what the quiet ones would need before the next piece goes out.`;
  assert.match(judge(sample, "reflective", "question_series"), /product_pitch_leadin/u);
});

test("R7 an invented figure fails", () => {
  const sample = `What would change if applause arrived before anyone asked to stay?

A quiet practice can matter before a crowd of 61 learns its name.

Ask what the quiet ones would need before the next piece goes out.`;
  assert.match(judge(sample, "reflective", "question_series"), /unsupported_figure/u);
});

test("R8 an invented personal story fails", () => {
  const sample = `What would change if the room had stayed a workshop instead of a stage?

When I launched the first small circle, the quiet was the useful part.

Ask what the quiet ones would need before the next piece goes out.`;
  assert.match(judge(sample, "reflective", "perspective_shift"), /unsupported_story/u);
});

test("R8b a story grounded by a journal claim passes", () => {
  const sample = `What would change if the room had stayed a workshop instead of a stage?

When I launched the first small circle, the quiet was the useful part.

Ask what the quiet ones would need before the next piece goes out.`;
  assert.equal(judge(sample, "reflective", "perspective_shift", subject, {}, {
    claims: [{text: "The first circle stayed quiet.", type: "story", by: ["journal:1"]}],
  }), "");
});

test("R9 dropping a connected source to keep one point fails", () => {
  const note = judge(good, "reflective", "question_series", subject, {
    founder_sources: [
      {id: "journal:1", text: "A journal note about keeping a practice without counting applause."},
      {id: "idea:2", text: "An idea about the same quiet practice."},
    ],
  }, {dropped: ["Dropped idea:2 to keep one point."]});
  assert.match(note, /one_point_drop/u);
});

test("R9b dropping a non-connecting source with a real reason passes", () => {
  assert.equal(judge(good, "reflective", "question_series", subject, {
    founder_sources: [
      {id: "journal:1", text: "A journal note about keeping a practice without counting applause."},
      {id: "idea:2", text: "An idea about a separate product launch."},
    ],
  }, {dropped: ["Dropped idea:2 because it describes a different launch."]}), "");
});

test("R10 more than three knowledge sources fails", () => {
  const ids = ["journal:1", "idea:2", "idea:3", "idea:4"];
  const note = judge(good, "reflective", "question_series", subject, {
    founder_sources: ids.map(id => ({id, text: "A note about the same quiet practice and the reader who stays."})),
  }, {
    sources: ["subject:1", ...ids],
    source_fit: ["subject:1", ...ids].map(id => ({id, why: "It develops the same practice."})),
  });
  assert.match(note, /too_many_sources/u);
});

test("R11 a missing pattern_ref fails", () => {
  const raw = resultFor(good, "question_series");
  delete (raw as {pattern_ref?: unknown}).pattern_ref;
  const wire = {v: 3, creator: "fixture_creator", post_id: "7654321", format: "short_post", ...briefFor("reflective", "question_series")};
  assert.match(checkV3(raw, contextFromBrief(wire as unknown as Record<string, unknown>)), /pattern_ref \{id,origin,structure_type,idea_type,why\} is required/u);
});

test("R12 an idea_type echo mismatch fails", () => {
  const note = judge(good, "reflective", "question_series", subject, {}, {
    pattern_ref: {id: "post:3001", origin: "founder_winner", structure_type: "question_series", idea_type: "emotional", why: "The question series fits this reflective idea because it opens a new angle."},
  });
  assert.match(note, /idea_type must echo/u);
});

test("R13 a rejection envelope still uses the exact master check", () => {
  const wire = {v: 3, creator: "fixture_creator", post_id: "7654321", format: "short_post", ...briefFor("reflective", "question_series")};
  const sent = contextFromBrief(wire as unknown as Record<string, unknown>);
  const rejected = {v: 3, request_id: "00000000-0000-4000-8000-000000000499", generated_at: "2026-12-08T00:00:00.000Z", status: "rejected", error: {code: "no_fitting_source", detail: "What distinction should this draft explain?"}};
  assert.equal(checkV3(rejected, sent), "What distinction should this draft explain?");
  assert.equal(checkV3({...rejected, sample: "no"}, sent), "incompatible writer response");
});

test("P1 a practical subject with founder how-to steps passes", () => {
  assert.equal(judge(practical, "practical", "how_to_steps", "how to turn one long post into a week of replies"), "");
});

test("P2 a practical list may not use a You get lead-in", () => {
  const sample = `Start from the claim the long piece already proved.

You get:
- a reply
- a thread

The week then has several jobs instead of one smaller copy.`;
  assert.match(judge(sample, "practical", "how_to_steps", "how to turn one long post into a week of replies"), /product_pitch_leadin/u);
});

test("O1 an observational subject with a founder observation list passes", () => {
  assert.equal(judge(observed, "observational", "observation_list", "I noticed people who publish often still misplace the point"), "");
});

test("O2 an observational closer that restates its opener fails", () => {
  const sample = `Notice which line would still make sense alone.

- A daily page can still hide the decision.
- A busy week can still leave the reader guessing.

Notice which line would still make sense alone.`;
  assert.match(judge(sample, "observational", "observation_list", "I noticed people who publish often still misplace the point"), /closer_restates_opener/u);
});

test("G1 a v4.1 brief does not receive v4.2 quality rules", () => {
  const sample = failing + "\n\n" + failing;
  const issues = qualityIssues({sample, idea_type: "reflective", structure_type: "question_series", subject: failing, anchor: "", sourceTexts: [failing], storySupported: false, dropped: [], deliveredKnowledge: ["journal:1"], usedKnowledge: ["journal:1"]});
  assert.ok(issues.some(issue => issue.code === "paraphrase_subject"));
  const brief = {
    v: 3, creator: "fixture_creator", post_id: "7654321", format: "short_post",
    writer_contract: {id: PATTERN_FIRST_STUDY_CONTRACT, sha256: V41_SHA, instructions: "v4.1"},
    creator_text: "Keep the decision above the meeting transcript.",
    controls: {version: 1, source: "all", subject: {id: "subject:1", text: failing}},
    founder_sources: [{id: "journal:1", text: "A journal note."}], notion_sources: [],
  };
  const raw = resultFor(sample, "question_series", {
    moves: [{n: 1, job: "Open", device: "Statement", creator_line: "Keep the decision", draft_line: "One of the strangest feelings."}],
    pattern_ref: undefined,
  });
  delete (raw as {pattern_ref?: unknown}).pattern_ref;
  assert.equal(checkV3(raw, contextFromBrief(brief)), "");
});

test("G2 a v4.1 good result is unchanged", () => {
  const contract = masterStudyContract(PATTERN_FIRST_STUDY_CONTRACT);
  const brief = {...fixtures.brief, writer_contract: contract};
  const sent = contextFromBrief(brief);
  const result = structuredClone(fixtures.response);
  const withMoves = {...result, moves: [{n: 1, job: "Lead with the decision", device: "Direct statement",
    creator_line: "Keep the decision above the meeting transcript.", draft_line: "Record the decision in the first line."}], editorial: {
      ...result.editorial, pattern: {...result.editorial.pattern, applications: [{n: 1, reason: "Leading with the decision lets the reader evaluate the notes."}], override: undefined},
    }};
  delete withMoves.editorial.pattern.override;
  assert.equal(checkV3(withMoves, sent), "");
  assert.equal(checkV3(result, contextFromBrief(fixtures.brief)), "");
});

const anchorList = [
  "Creative batch before noon",
  "Managerial batch after lunch",
  "Inbox only once",
  "No meetings in the morning",
  "One hard problem first",
  "Admin in a single block",
  "Phone stays in the other room",
  "Writing before messages",
  "Review the list at four",
  "Stop when the block ends",
  "Leave the desk clear",
  "Plan tomorrow before closing",
].map((item, index) => `${index + 1}. ${item}`).join("\n");

test("relists_anchor_items flags prose that walks the anchor in order and adds nothing", () => {
  const round2 = [
    "The creative batch comes before noon.",
    "The managerial batch starts after lunch.",
    "The inbox is opened only once.",
    "No meetings sit in the morning.",
    "One hard problem comes first.",
    "Admin stays in a single block.",
    "The phone stays in the other room.",
    "Creative batch, managerial batch, inbox, meetings, the hard problem, admin, and the phone.",
  ].join(" ");
  const round1 = [
    "The creative batch before noon is a decision made in advance, so the afternoon is not renegotiated.",
    "The managerial batch after lunch holds only because the priority was chosen before the day started.",
    "The inbox only once matters when the reply can wait until the argument is already written.",
    "No meetings in the morning leaves the hard thinking where a calendar used to sit.",
    "One hard problem first is the commitment the list itself never explains.",
    "Admin in a single block works once the boundary is a promise rather than a leftover.",
    "The phone in the other room is a refusal to renegotiate the morning with every ping.",
    "Writing before messages keeps the draft ahead of other people's urgency.",
    "Review the list at four asks whether the decision still holds, not whether the items repeat.",
  ].join(" ");
  const earlier = [
    "The creative batch comes before noon.",
    "The managerial batch starts after lunch.",
    "The inbox is opened only once.",
    "What changed for me was leaving the afternoon unscheduled on purpose.",
    "That choice made the morning usable.",
  ].join(" ");
  const sourced = [
    "The creative batch comes before noon.",
    "The managerial batch starts after lunch.",
    "The inbox is opened only once.",
    "No meetings sit in the morning.",
    "Tuesday record shows the plan held through the whole afternoon without a change.",
  ].join(" ");
  const source = { id: "journal:9", text: "Tuesday record shows the plan held through the whole afternoon without a change." };
  const fail = qualityIssues(baseQuality(round2, anchorList));
  const pass = qualityIssues(baseQuality(round1, anchorList));
  const before = qualityIssues(baseQuality(earlier, anchorList));
  const cited = qualityIssues({ ...baseQuality(sourced, anchorList), sourcePassages: [source] });
  assert.ok(fail.some(issue => issue.code === "relists_anchor_items"));
  assert.equal(pass.some(issue => issue.code === "relists_anchor_items"), false);
  assert.equal(before.some(issue => issue.code === "relists_anchor_items"), false);
  assert.ok(cited.some(issue => issue.code === "relists_anchor_items"));
  const detail = fail.find(issue => issue.code === "relists_anchor_items")!.detail;
  assert.match(detail, /\d+ successive sentences/);
  assert.equal(/creative batch|decision made/i.test(detail), false);
});

test("a scattered paraphrase walk fires and an extended walk does not", () => {
  const names = anchorListItems(anchorList);
  const scattered = [0, 3, 6, 9].map(index => `A separate note sits here.\n${names[index]}.`).join("\n\n");
  const extended = names.slice(0, 9).map(name => `${name} is a decision made in advance, so the afternoon is not renegotiated.`).join("\n\n");
  const shortAnchor = names.slice(0, 3).map((name, index) => `${index + 1}. ${name}`).join("\n");
  const shortDraft = names.slice(0, 3).map(name => `${name}.`).join("\n\n");
  const scatteredScore = scoreProseRelist(scattered, names, []);
  const extendedScore = scoreProseRelist(extended, names, []);
  const shortScore = scoreProseRelist(shortDraft, anchorListItems(shortAnchor), []);
  assert.ok(scatteredScore.longestRun < 4);
  assert.ok(scatteredScore.anchorMapped >= 4);
  assert.ok(scatteredScore.orderedMapped >= 4);
  assert.ok(scatteredScore.paraphraseShare >= RELIST.paraphraseDensity);
  assert.equal(scatteredScore.skeletonMirrors, true);
  assert.equal(proseRelistFires(scatteredScore, names.length), true);
  assert.ok(qualityIssues(baseQuality(scattered, anchorList)).some(issue => issue.code === "relists_anchor_items"));
  assert.ok(extendedScore.anchorMapped >= 9);
  assert.ok(extendedScore.extendedShare > extendedScore.paraphraseShare);
  assert.equal(proseRelistFires(extendedScore, names.length), false);
  assert.equal(qualityIssues(baseQuality(extended, anchorList)).some(issue => issue.code === "relists_anchor_items"), false);
  assert.equal(proseRelistFires(shortScore, 3), false);
  assert.equal(qualityIssues(baseQuality(shortDraft, shortAnchor)).some(issue => issue.code === "relists_anchor_items"), false);
  const detail = qualityIssues(baseQuality(scattered, anchorList)).find(issue => issue.code === "relists_anchor_items")!.detail;
  assert.equal(/creative|decision made/i.test(detail), false);
});

test("score-v42-relist prints counts only", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "relist-"));
  const draft = path.join(dir, "draft.txt");
  const anchor = path.join(dir, "anchor.txt");
  const names = anchorListItems(anchorList);
  writeFileSync(anchor, anchorList);
  writeFileSync(draft, [0, 3, 6, 9].map(index => `A separate note sits here.\n${names[index]}.`).join("\n\n"));
  const run = spawnSync(process.execPath, ["scripts/run.js", "tsx", "scripts/score-v42-relist.ts", "--draft", draft, "--anchor", anchor], {encoding: "utf8"});
  assert.equal(run.status, 0, run.stderr);
  for (const key of ["sentences", "anchorMapped", "fresh", "longestRun", "orderedMapped"]) assert.match(run.stdout, new RegExp("^" + key + " \\d+$", "m"));
  assert.match(run.stdout, /^paraphraseShare \d+\.\d{2}$/m);
  assert.match(run.stdout, /^extendedShare \d+\.\d{2}$/m);
  assert.match(run.stdout, /^skeletonMirrors [01]$/m);
  assert.equal(/creative|noon|batch/i.test(run.stdout), false);
});

test("relists_anchor_items flags a draft that repeats the anchor list", () => {
  const anchor = "1. Creative batch\n2. Managerial batch\n3. Admin batch";
  const sample = `The list was decided earlier.\n\n1. Creative batch\n2. Managerial batch\n3. Admin batch\n\nThat order is the whole post.`;
  const issues = qualityIssues(baseQuality(sample, anchor));
  assert.ok(issues.some(issue => issue.code === "relists_anchor_items"));
  assert.equal(issues.some(issue => /Creative batch/.test(issue.detail)), false);
});

test("near_verbatim_source reports the source id and not the copied words", () => {
  const copied = "The shutdown routine starts when the last tab is closed and the notebook is shut.";
  const sample = `A different opening asks what the boundary is for.\n\n${copied}\n\nThe point is the decision, not the checklist.`;
  const issues = qualityIssues({...baseQuality(sample, ""), sourcePassages: [{id: "journal:9", text: copied}]});
  const hit = issues.find(issue => issue.code === "near_verbatim_source");
  assert.ok(hit);
  assert.equal(hit.detail, "journal:9");
  assert.equal(/shutdown routine/.test(hit.detail), false);
});

test("a closer that only re-lists the body items fails", () => {
  const sample = `What would change if the work had a boundary?\n\n- creative batch\n- managerial batch\n\ncreative batch and managerial batch.`;
  const issues = qualityIssues(baseQuality(sample, ""));
  assert.ok(issues.some(issue => issue.code === "closer_restates_opener"));
});

test("the pattern section shows the winner, idea type, retrieval and a passing quality check", () => {
  const value = resultFor(good, "question_series");
  const html = renderToStaticMarkup(React.createElement(StudyWriteDetails, {
    value, labels: {},
    selection: {topic: "practice", theme_source: "founder_subject", sent: ["journal:1"], excerpted: [], excluded: {},
      retrieval: {queries: 4, threshold: 0.81, top_scores: [0.91, 0.84, 0.8, 0.44, 0.08]}},
    patterns: [{id: "post:3001", origin: "founder_winner", structure_type: "question_series", text: "Keep this move.", rank: 1, reach_vs_usual: 3}],
  }));
  assert.match(html, /Your winner · post 3001 · 3× usual reach · question_series/u);
  assert.match(html, /Idea type · reflective/u);
  assert.match(html, /Retrieval: 4 queries · threshold 0.81 · top scores 0.91, 0.84, 0.8, 0.44, 0.08/u);
  assert.match(html, /Quality checks: passed/u);
  const creator = renderToStaticMarkup(React.createElement(StudyWriteDetails, {
    value: {...value, pattern_ref: {id: "x:7654321", origin: "creator", structure_type: "perspective_shift", idea_type: "reflective", why: "No founder pattern carried the turn.", override_reason: "The founder patterns were questions and this request needed a shift."}},
    labels: {},
  }));
  assert.match(creator, /Creator · x:7654321/u);
  assert.match(creator, /override: The founder patterns were questions/u);
});
