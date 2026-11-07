"use strict";

(function (root) {
  function captureTranscriptScroll(transcript) {
    if (!transcript) return null;
    return { scrollTop: Number(transcript.scrollTop) || 0 };
  }

  function newestTurn(transcript, speaker) {
    const turns = transcript?.querySelectorAll?.(`[data-conversation-speaker="${speaker}"]`) || [];
    return turns.length ? turns[turns.length - 1] : null;
  }

  function placeTurnAtTranscriptStart(transcript, turn) {
    if (!transcript || !turn) return;
    const transcriptTop = transcript.getBoundingClientRect?.().top;
    const turnTop = turn.getBoundingClientRect?.().top;
    if (!Number.isFinite(transcriptTop) || !Number.isFinite(turnTop)) return;
    transcript.scrollTop = Math.max(0, transcript.scrollTop + turnTop - transcriptTop);
  }

  function restoreTranscriptScroll(transcript, prior, intent = "preserve") {
    if (!transcript) return;
    if (prior) transcript.scrollTop = prior.scrollTop;
    const speaker = intent === "latest-user" ? "user" : intent === "latest-assistant" ? "assistant" : null;
    if (speaker) placeTurnAtTranscriptStart(transcript, newestTurn(transcript, speaker));
  }

  function captureChatScroll(feed) {
    if (!feed) return null;
    const top=Number(feed.scrollTop)||0,height=Number(feed.scrollHeight)||0,viewport=Number(feed.clientHeight)||0;
    return {scrollTop:top,nearBottom:height-viewport-top<64};
  }
  function restoreChatScroll(feed, prior, forceLatest=false) {
    if (!feed) return;
    feed.scrollTop=!prior || forceLatest || prior.nearBottom ? Math.max(0,(Number(feed.scrollHeight)||0)-(Number(feed.clientHeight)||0)) : prior.scrollTop;
  }
  const api = { captureTranscriptScroll, restoreTranscriptScroll, captureChatScroll, restoreChatScroll };
  root.ACCConversationScroll = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? window : globalThis);
