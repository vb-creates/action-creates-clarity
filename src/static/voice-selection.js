"use strict";

(function (root) {
  function voiceIdentifier(voice) {
    if (!voice || typeof voice !== "object") return "";
    const uri = typeof voice.voiceURI === "string" ? voice.voiceURI.trim() : "";
    const name = typeof voice.name === "string" ? voice.name.trim() : "";
    const lang = typeof voice.lang === "string" ? voice.lang.trim().toLowerCase() : "";
    return uri || `${name}\u0000${lang}`;
  }

  function isEnglishVoice(voice) {
    return /^en(?:[-_]|$)/i.test(String(voice?.lang || ""));
  }

  function compareVoice(a, b) {
    const key = (voice) => [
      isEnglishVoice(voice) ? 0 : 1,
      voice.localService ? 0 : 1,
      String(voice.lang || "").toLowerCase() === "en-us" ? 0 : 1,
      String(voice.lang || "").toLowerCase(),
      String(voice.name || "").toLowerCase(),
      voiceIdentifier(voice).toLowerCase(),
    ];
    const aKey = key(a);
    const bKey = key(b);
    for (let index = 0; index < aKey.length; index += 1) {
      if (aKey[index] < bKey[index]) return -1;
      if (aKey[index] > bKey[index]) return 1;
    }
    return 0;
  }

  function selectVoice(voices, savedIdentifier = "") {
    const usable = Array.isArray(voices) ? voices.filter((voice) => voiceIdentifier(voice)) : [];
    const saved = usable.find((voice) => voiceIdentifier(voice) === savedIdentifier);
    if (saved) return saved;
    return usable.sort(compareVoice)[0] || null;
  }

  function firstSpeakableCharacterIndex(text) {
    const match = String(text || "").match(/[\p{L}\p{N}]/u);
    return match ? match.index : 0;
  }

  function speakerEnabledFromStored(value) {
    return value !== "off";
  }

  function speakerToggleAction(enabled, latestAssistantText) {
    if (!enabled) return "stop";
    return String(latestAssistantText || "").trim() ? "play-latest" : "enable-only";
  }

  function createSpeechPlaybackController({ synthesis, Utterance, getVoice, onState, schedule, clearSchedule }) {
    const defer = schedule || ((callback) => setTimeout(callback, 0));
    const cancelDeferred = clearSchedule || ((timer) => clearTimeout(timer));
    let sequence = 0;
    let currentJob = null;
    let activeUtterance = null;
    let voiceWaiter = null;
    let startTimer = null;

    function emit(status, utterance = null) {
      onState?.({ status, utterance });
    }

    function clearVoiceWaiter() {
      if (!voiceWaiter) return;
      synthesis.removeEventListener?.("voiceschanged", voiceWaiter);
      voiceWaiter = null;
    }

    function clearStartTimer() {
      if (startTimer === null) return;
      cancelDeferred(startTimer);
      startTimer = null;
    }

    function isCurrent(job) {
      return currentJob === job && job.id === sequence;
    }

    function waitForVoice(job) {
      if (!isCurrent(job)) return;
      const voice = getVoice();
      if (voice) {
        clearVoiceWaiter();
        // A separate task lets a browser finish its previous cancellation/voice-loading work
        // before it receives this complete, new utterance.
        clearStartTimer();
        startTimer = defer(() => {
          startTimer = null;
          start(job);
        });
        emit("starting");
        return;
      }
      emit("waiting");
      if (voiceWaiter) return;
      voiceWaiter = () => waitForVoice(job);
      if (synthesis.addEventListener) synthesis.addEventListener("voiceschanged", voiceWaiter);
      else synthesis.onvoiceschanged = voiceWaiter;
    }

    function restartFromBeginning(job) {
      if (!isCurrent(job)) return;
      synthesis.cancel();
      activeUtterance = null;
      if (job.restarts >= 1) {
        currentJob = null;
        emit("error");
        return;
      }
      job.restarts += 1;
      emit("restarting");
      waitForVoice(job);
    }

    function start(job) {
      if (!isCurrent(job)) return;
      const voice = getVoice();
      if (!voice) {
        waitForVoice(job);
        return;
      }
      const utterance = new Utterance(job.text);
      const firstSpeakable = firstSpeakableCharacterIndex(job.text);
      let sawFirstBoundary = false;
      utterance.voice = voice;
      activeUtterance = utterance;
      utterance.onstart = () => {
        if (activeUtterance !== utterance || !isCurrent(job)) return;
        emit("speaking", utterance);
      };
      utterance.onboundary = (event) => {
        if (activeUtterance !== utterance || !isCurrent(job) || sawFirstBoundary) return;
        sawFirstBoundary = true;
        // Chrome supplies charIndex before speaking a word. If its first boundary is later
        // than the response's opening text, cancel rather than silently speaking from the middle.
        if (Number.isInteger(event?.charIndex) && event.charIndex > firstSpeakable) restartFromBeginning(job);
      };
      utterance.onend = utterance.onerror = () => {
        if (activeUtterance !== utterance || !isCurrent(job)) return;
        activeUtterance = null;
        currentJob = null;
        emit("idle");
      };
      synthesis.speak(utterance);
    }

    function play(text) {
      const completeText = String(text || "");
      if (!completeText) return;
      stop();
      const job = { id: sequence, text: completeText, restarts: 0 };
      currentJob = job;
      waitForVoice(job);
    }

    function stop() {
      sequence += 1;
      currentJob = null;
      activeUtterance = null;
      clearVoiceWaiter();
      clearStartTimer();
      synthesis.cancel();
      emit("idle");
    }

    return { play, stop };
  }

  const api = { voiceIdentifier, selectVoice, firstSpeakableCharacterIndex, speakerEnabledFromStored, speakerToggleAction, createSpeechPlaybackController };
  root.ACCVoiceSelection = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? window : globalThis);
