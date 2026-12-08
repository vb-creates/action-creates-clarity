import test from "node:test";
import assert from "node:assert/strict";
import { COMPATIBLE, compatible, structureType } from "../lib/winner-learning";
import { IDEA_TYPES, STRUCTURE_TYPES } from "../lib/study-v42-quality";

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
