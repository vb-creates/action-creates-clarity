import test from "node:test";
import assert from "node:assert/strict";
import { REACH_ORDER_CAP, patternMultiples, rankFounderPatterns } from "../lib/study-writer";
import { COMPATIBLE, compatible, questionStack, structureType } from "../lib/winner-learning";
import { IDEA_TYPES, STRUCTURE_TYPES } from "../lib/study-v42-quality";

const benchmark = "how many people would notice if you stopped publishing for a month? how many would actively seek out your work? how many would recommend your work to a friend?";

test("a stacked question, including the benchmark shape, is a question series", () => {
  assert.equal(questionStack(benchmark), true);
  assert.equal(structureType(benchmark), "question_series");
  assert.equal(structureType("How many people would notice\nHow many would seek out the work\nHow many would recommend it to a friend"), "question_series");
  assert.equal(structureType("What if the first line asked less?\n\nWhat would they need next?"), "question_series");
});

test("structureType reads the synthetic cues", () => {
  assert.equal(structureType("What if the first line asked less?\n\nWhat would they need next?"), "question_series");
  assert.equal(structureType("The $99 guide\nYou get:\n- templates\n- calls"), "product_listicle");
  assert.equal(structureType("1. Write the hook before the draft.\n2. Cut the sentence that repeats it."), "how_to_steps");
  assert.equal(structureType("16 books to reread when a draft goes quiet"), "observation_list");
  assert.equal(structureType("10 mental models worth keeping on the desk"), "observation_list");
  assert.equal(structureType("It works not because it is loud, rather than because it is long."), "contrast_reframe");
  assert.equal(structureType("When I started years ago I kept the notebook by the door."), "first_person_story");
  assert.equal(structureType("A quiet page."), "one_liner");
  assert.equal(structureType("The verdict\nWorth keeping when the page is short.\nSkip when it repeats the opening."), "verdict_list");
  assert.equal(structureType("This offer stack adds a second bonus after the first purchase and before support begins."), "offer_stack");
  assert.equal(structureType("The work changes when the reader is specific and the promise is concrete enough to use tomorrow morning."), "perspective_shift");
});

test("an emotional idea and a practical idea do not share the same top pattern", () => {
  const posts = [
    {id: "post:273", text: "The work changes when the reader is specific and the promise is concrete enough to use tomorrow morning.", reach: 2.73, structure: structureType("The work changes when the reader is specific and the promise is concrete enough to use tomorrow morning.")},
    {id: "post:189", text: "What if the first line asked less?\n\nWhat would they need next?", reach: 1.89, structure: "question_series" as const},
    {id: "post:160", text: "1. Write the hook before the draft.\n2. Cut the sentence that repeats it.", reach: 1.6, structure: "how_to_steps" as const},
  ];
  const emotional = rankFounderPatterns(posts, "emotional");
  const practical = rankFounderPatterns(posts, "practical");
  assert.equal(emotional[0].structure, "question_series");
  assert.equal(emotional[0].id, "post:189");
  assert.equal(practical[0].structure, "how_to_steps");
  assert.equal(practical[0].id, "post:160");
  assert.notEqual(emotional[0].id, practical[0].id);
  assert.ok(emotional.some(post => post.structure === "perspective_shift"));
  assert.equal(practical.some(post => post.structure === "perspective_shift"), false);
});

test("a 79.4× observation list does not take second place for both idea types", () => {
  const posts = [
    {id: "post:list", text: "16 books to reread when a draft goes quiet", reach: 79.4, structure: "observation_list" as const},
    {id: "post:q", text: "What if the first line asked less?\n\nWhat would they need next?", reach: 2.1, structure: "question_series" as const},
    {id: "post:shift", text: "The work changes when the reader is specific and the promise is concrete enough to use tomorrow morning.", reach: 1.8, structure: "perspective_shift" as const},
    {id: "post:how", text: "1. Write the hook before the draft.\n2. Cut the sentence that repeats it.", reach: 2, structure: "how_to_steps" as const},
    {id: "post:contrast", text: "It works not because it is loud, rather than because it is long.", reach: 1.7, structure: "contrast_reframe" as const},
  ];
  const reflective = rankFounderPatterns(posts, "reflective");
  const practical = rankFounderPatterns(posts, "practical");
  assert.equal(reflective[0].id, "post:q");
  assert.equal(practical[0].id, "post:how");
  assert.notEqual(reflective[1].id, "post:list");
  assert.notEqual(practical[1].id, "post:list");
  assert.equal(reflective[1].structure, "perspective_shift");
  assert.ok(practical[1].reach <= REACH_ORDER_CAP);
  const closest = rankFounderPatterns([
    {id: "post:list", text: "16 books to reread when a draft goes quiet", reach: 79.4, structure: "observation_list"},
    {id: "post:contrast", text: "It works not because it is loud, rather than because it is long.", reach: 1.6, structure: "contrast_reframe"},
  ], "practical");
  assert.equal(closest[0].id, "post:contrast");
  assert.equal(closest[1].id, "post:list");
  assert.equal(closest[1].reach, 79.4);
  const only = rankFounderPatterns([
    {id: "post:list", text: "16 books to reread when a draft goes quiet", reach: 79.4, structure: "observation_list"},
  ], "practical");
  assert.equal(only[0].id, "post:list");
});

test("a question stack at 1.5× is offered for reflective, emotional and observational ideas", () => {
  const posts = [
    {id: "post:list", text: "16 books to reread when a draft goes quiet", reach: 211.76, structure: "observation_list" as const},
    {id: "post:q", text: benchmark, reach: 2.2, structure: "question_series" as const},
    {id: "post:shift", text: "The work changes when the reader is specific and the promise is concrete enough to use tomorrow morning.", reach: 3, structure: "perspective_shift" as const},
    {id: "post:contrast", text: "It works not because it is loud, rather than because it is long.", reach: 1.8, structure: "contrast_reframe" as const},
  ];
  for (const idea of ["reflective", "emotional", "observational"] as const) {
    const ranked = rankFounderPatterns(posts, idea);
    assert.ok(ranked.some(post => post.id === "post:q"), idea);
    assert.notEqual(ranked[0].id, "post:list", idea);
    assert.ok(ranked[0].reach <= REACH_ORDER_CAP, idea);
  }
});

test("pattern multiples use an aged rate, and a thin or tiny baseline yields none", () => {
  const day = 36e5 * 48;
  const measured = "2026-12-08T00:00:00.000Z";
  const posts = [1, 2, 3, 4, 5].map(index => ({
    id: String(index), views: index === 5 ? 200 : 100, createdAt: new Date(Date.parse(measured) - day).toISOString(), measuredAt: measured,
  }));
  const multiples = patternMultiples(posts, 1, 1);
  assert.ok(Math.abs((multiples.get("5") || 0) - 2) < 0.01);
  assert.equal(patternMultiples([{id: "1", views: 21176, createdAt: "", measuredAt: ""}], 4, 2).size, 0);
  assert.equal(patternMultiples([{id: "1", views: 21176, createdAt: "", measuredAt: ""}], 0, 6).size, 0);
  assert.equal(patternMultiples([{id: "1", views: 300, createdAt: "", measuredAt: ""}], 100, 6).get("1"), 3);
});

test("compatible follows the idea-to-structure matrix", () => {
  for (const idea of IDEA_TYPES) {
    for (const structure of STRUCTURE_TYPES) {
      assert.equal(compatible(idea, structure), COMPATIBLE[idea].includes(structure), idea + " " + structure);
    }
  }
  assert.equal(compatible("reflective", "product_listicle"), false);
  assert.equal(compatible("reflective", "question_series"), true);
  assert.equal(compatible("emotional", "offer_stack"), false);
  assert.equal(compatible("product", "product_listicle"), true);
  assert.equal(compatible("nope", "question_series"), false);
  assert.equal(compatible("reflective", "nope"), false);
});
