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
