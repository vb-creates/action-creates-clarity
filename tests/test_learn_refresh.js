"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { capturePageScroll, restorePageScroll } = require("../src/static/learn-refresh.js");

test("captures and restores the page scroll position around an in-place Learn refresh", () => {
  const calls = [];
  const page = { scrollX: 12, scrollY: 640, scrollTo(x, y) { calls.push([x, y]); } };

  const position = capturePageScroll(page);
  page.scrollX = 0;
  page.scrollY = 0;
  restorePageScroll(page, position);

  assert.deepEqual(position, { x: 12, y: 640 });
  assert.deepEqual(calls, [[12, 640]]);
});
