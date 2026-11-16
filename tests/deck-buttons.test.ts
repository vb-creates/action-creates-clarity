import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { TapButton, TapProvider } from "../components/people-taps";
import { advanceDeck } from "../lib/feed-merge";
import { pendingAfterResync, tapButtonView } from "../lib/taps";

test("a fresh card loads with every action button enabled", () => {
  const html = renderToStaticMarkup(createElement(TapProvider, {
    personId: 1,
    canUndo: false,
    onMove: () => undefined,
    onAct: () => undefined,
    onUndo: () => undefined,
    children: [
      createElement(TapButton, { intent: "replied", label: "I replied", primary: true }),
      createElement(TapButton, { intent: "skip", label: "Skip" }),
      createElement(TapButton, { intent: "back", label: "Back" }),
      createElement(TapButton, { intent: "next", label: "Next" }),
      createElement(TapButton, { intent: "they_replied", label: "They replied", ghost: true }),
      createElement(TapButton, { intent: "opt_out", label: "Opt-out", ghost: true }),
    ],
  }));
  assert.equal(html.includes("Saved"), false);
  assert.equal(html.includes("disabled"), false);
  for (const label of ["I replied", "Skip", "Back", "Next", "They replied", "Opt-out"]) {
    assert.equal(html.includes(label), true);
  }
});

test("a re-sync clears a stuck Saved state and I replied advances the deck", () => {
  const stuck = tapButtonView({ intent: "skip", label: "Skip", pending: "replied", canUndo: true });
  assert.equal(stuck.text, "Skip");
  assert.equal(stuck.disabled, false);
  assert.equal(tapButtonView({ intent: "next", label: "Next", pending: "replied", canUndo: true }).disabled, false);
  assert.equal(tapButtonView({ intent: "back", label: "Back", pending: "replied", canUndo: true }).disabled, false);
  const flashed = tapButtonView({ intent: "replied", label: "I replied", pending: "replied", canUndo: true });
  assert.equal(flashed.text, "Saved");
  const cleared = tapButtonView({ intent: "replied", label: "I replied", pending: pendingAfterResync(), canUndo: false });
  assert.equal(cleared.text, "I replied");
  assert.equal(cleared.disabled, false);

  const people = [{ id: 1, handle: "mannietimes" }, { id: 2, handle: "nextperson" }];
  const replied = advanceDeck(people, 0);
  assert.equal(replied.items[0].handle, "nextperson");
  assert.equal(replied.index, 0);
  assert.equal(replied.count, 1);
  const skipped = advanceDeck(people, 0);
  assert.equal(skipped.count, people.length - 1);
  assert.equal(tapButtonView({ intent: "replied", label: "I replied", pending: "", canUndo: true }).disabled, false);
});
