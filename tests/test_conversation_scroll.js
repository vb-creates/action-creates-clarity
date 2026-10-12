"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { captureTranscriptScroll, restoreTranscriptScroll } = require("../src/static/conversation-scroll.js");

function turn(speaker, top) {
  return {
    getBoundingClientRect() { return { top }; },
    speaker,
  };
}

function transcript(scrollTop, turns) {
  return {
    scrollTop,
    getBoundingClientRect() { return { top: 100 }; },
    querySelectorAll(selector) {
      const speaker = selector.match(/data-conversation-speaker="([^"]+)"/)?.[1];
      return turns.filter((item) => item.speaker === speaker);
    },
  };
}

test("keeps the newest user turn in view while ACC is thinking", () => {
  const previous = transcript(35, []);
  const current = transcript(35, [turn("assistant", 120), turn("user", 420)]);
  restoreTranscriptScroll(current, captureTranscriptScroll(previous), "latest-user");
  assert.equal(current.scrollTop, 355);
});

test("positions the beginning of the newest assistant response instead of its bottom", () => {
  const previous = transcript(200, []);
  const current = transcript(200, [turn("assistant", 90), turn("user", 300), turn("assistant", 640)]);
  restoreTranscriptScroll(current, captureTranscriptScroll(previous), "latest-assistant");
  assert.equal(current.scrollTop, 740);
});

test("ordinary renders preserve a reader's existing transcript position", () => {
  const previous = transcript(278, []);
  const current = transcript(0, [turn("assistant", 100), turn("user", 360)]);
  restoreTranscriptScroll(current, captureTranscriptScroll(previous));
  assert.equal(current.scrollTop, 278);
});

test("speaker-control updates preserve the transcript position", () => {
  const previous = transcript(312, []);
  const current = transcript(0, [turn("assistant", 100), turn("user", 420)]);
  restoreTranscriptScroll(current, captureTranscriptScroll(previous), "preserve");
  assert.equal(current.scrollTop, 312);
});

test("a missing target falls back to preserving transcript position instead of resetting to the first turn", () => {
  const previous = transcript(145, []);
  const current = transcript(0, [turn("assistant", 100)]);
  restoreTranscriptScroll(current, captureTranscriptScroll(previous), "latest-user");
  assert.equal(current.scrollTop, 145);
});
