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

  const api = { captureTranscriptScroll, restoreTranscriptScroll };
  root.ACCConversationScroll = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? window : globalThis);
