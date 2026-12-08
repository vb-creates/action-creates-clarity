import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { classifyIdeaType } from "../lib/idea-type";
import { StudyWritingControls } from "../components/study-writing-controls";

const failing = "one of the strangest feelings is watching your follower count climb and not knowing if a single person in it wants to hear more from you";

test("the failing follower subject is reflective or emotional", () => {
  assert.ok(["reflective", "emotional"].includes(classifyIdeaType(failing)));
});

test("a how-to subject is practical and a priced you-get subject is product", () => {
  assert.equal(classifyIdeaType("how to turn one long post into a week of replies"), "practical");
  assert.equal(classifyIdeaType("The $99 field guide. You get: templates and office hours."), "product");
});

test("divided my day into 3 (4 hour) batches stays practical even when the anchor says when I", () => {
  const subject = "divided my day into 3 (4 hour) batches";
  const anchor = "When I divided the day into creative work and managerial work, the afternoon disappeared.";
  assert.equal(classifyIdeaType(subject), "practical");
  assert.equal(classifyIdeaType(subject, anchor), "practical");
});

test("a day split into creative and managerial batches is practical, not a story", () => {
  // Shape of post 2129521480731902178. "When I" used to force story ahead of the system.
  assert.equal(classifyIdeaType("When I split the day into a creative batch and a managerial batch, the unfinished work stops competing with itself."), "practical");
});

test("change their mind and the other mind variants are observational", () => {
  assert.equal(classifyIdeaType("...change their mind"), "observational");
  for (const phrase of ["change your mind", "changes his mind", "changed her mind", "changing my mind", "change our mind", "changing someone's mind"])
    assert.equal(classifyIdeaType(phrase), "observational", phrase);
});

test("willingness to change your mind is observational, not reflective", () => {
  // Shape of post 2129986797019209953. A question about people is still an observation.
  assert.equal(classifyIdeaType("Willingness to change your mind is rarer than a strong opinion. What does it mean when a public view can still be revised?"), "observational");
});

test("story, contrarian and observational cues stay distinct from the reflective default", () => {
  assert.equal(classifyIdeaType("When I started years ago I kept a paper list."), "story");
  assert.equal(classifyIdeaType("Most people stop before the useful distinction."), "contrarian");
  assert.equal(classifyIdeaType("I noticed people who reread the same paragraph."), "observational");
  assert.equal(classifyIdeaType("A quiet desk and an unfinished page."), "reflective");
});

test("the writing controls offer an Idea type select that defaults to Automatic", () => {
  const html = renderToStaticMarkup(React.createElement(StudyWritingControls, {
    outline: 1,
    settings: {ideaId: 0, source: "all", journalId: 0, notionId: "", instructions: "", subject: "A subject"},
    ideas: [], journals: [], pages: [], previousRequest: "", pending: false, recovery: false, supported: true,
  }));
  assert.match(html, /Idea type/);
  assert.match(html, /name="ideaType"/);
  assert.match(html, />Automatic</);
  assert.match(html, /value="reflective"/);
  assert.match(html, /value="product"/);
});
