"use strict";

(function (root) {
  function capturePageScroll(win) {
    return { x: Number(win?.scrollX) || 0, y: Number(win?.scrollY) || 0 };
  }

  function restorePageScroll(win, position) {
    if (!win || !position || typeof win.scrollTo !== "function") return;
    win.scrollTo(position.x, position.y);
  }

  const api = { capturePageScroll, restorePageScroll };
  root.ACCLearnRefresh = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? window : globalThis);
