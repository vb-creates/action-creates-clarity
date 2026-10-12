"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createSpeechPlaybackController,
  selectVoice,
  speakerEnabledFromStored,
  speakerToggleAction,
  voiceIdentifier,
} = require("../src/static/voice-selection.js");

function voice(name, lang, options = {}) {
  return { name, lang, voiceURI: options.voiceURI || `urn:${name}`, localService: Boolean(options.localService) };
}

test("uses the exact saved voice when it remains available", () => {
  const english = voice("English One", "en-US", { localService: true });
  const saved = voice("English Two", "en-GB", { localService: true });
  assert.equal(selectVoice([english, saved], voiceIdentifier(saved)), saved);
});

test("falls back deterministically to a local English voice", () => {
  const remoteEnglish = voice("Online English", "en-US");
  const localEnglish = voice("Local English", "en-GB", { localService: true });
  const nonEnglish = voice("Hindi", "hi-IN", { localService: true });
  assert.equal(selectVoice([remoteEnglish, nonEnglish, localEnglish]), localEnglish);
  assert.equal(selectVoice([localEnglish, remoteEnglish, nonEnglish]), localEnglish);
});

test("uses a stable ordered fallback when the saved voice disappears", () => {
  const alpha = voice("Alpha", "en-AU", { localService: true });
  const beta = voice("Beta", "en-US", { localService: true });
  assert.equal(selectVoice([alpha, beta], "missing-voice"), beta);
});

function scheduler() {
  let pending = [];
  return {
    defer(callback) {
      pending.push(callback);
      return callback;
    },
    cancel(callback) {
      pending = pending.filter((item) => item !== callback);
    },
    flush() {
      while (pending.length) pending.shift()();
    },
  };
}

function fakeSynthesis(voices = []) {
  const listeners = new Map();
  return {
    voices,
    spoken: [],
    cancelCount: 0,
    concurrentSpeaks: 0,
    activeUtterance: null,
    getVoices() { return this.voices; },
    addEventListener(type, listener) { listeners.set(type, listener); },
    removeEventListener(type, listener) {
      if (listeners.get(type) === listener) listeners.delete(type);
    },
    emit(type) { listeners.get(type)?.(); },
    speak(utterance) {
      if (this.activeUtterance) this.concurrentSpeaks += 1;
      this.activeUtterance = utterance;
      this.spoken.push(utterance);
      utterance.onstart?.();
    },
    cancel() { this.cancelCount += 1; this.activeUtterance = null; },
  };
}

class FakeUtterance {
  constructor(text) { this.text = text; }
}

function playbackHarness(voices = []) {
  const clock = scheduler();
  const synthesis = fakeSynthesis(voices);
  const states = [];
  const controller = createSpeechPlaybackController({
    synthesis,
    Utterance: FakeUtterance,
    getVoice: () => selectVoice(synthesis.getVoices()),
    onState: ({ status }) => states.push(status),
    schedule: (callback) => clock.defer(callback),
    clearSchedule: (timer) => clock.cancel(timer),
  });
  return { clock, controller, states, synthesis };
}

test("autoplay queues the complete response and begins from its first character", () => {
  const fullReply = "It feels like you are trying to bring three parts of life into the same room.";
  const { clock, controller, synthesis } = playbackHarness([voice("Local English", "en-US", { localService: true })]);
  controller.play(fullReply);
  clock.flush();

  assert.equal(synthesis.spoken.length, 1);
  assert.equal(synthesis.spoken[0].text, fullReply);
  synthesis.spoken[0].onboundary({ charIndex: 0 });
  assert.equal(synthesis.spoken.length, 1);
});

test("waits for delayed browser voices before playing the complete response", () => {
  const fullReply = "This response must wait for the selected voice.";
  const { clock, controller, states, synthesis } = playbackHarness();
  controller.play(fullReply);
  assert.deepEqual(synthesis.spoken, []);
  assert.equal(states.at(-1), "waiting");

  synthesis.voices = [voice("Local English", "en-US", { localService: true })];
  synthesis.emit("voiceschanged");
  clock.flush();
  assert.equal(synthesis.spoken.length, 1);
  assert.equal(synthesis.spoken[0].text, fullReply);
});

test("cancels and restarts from the beginning if browser playback reports a mid-response start", () => {
  const fullReply = "The first sentence must never be silently dropped by browser speech.";
  const { clock, controller, states, synthesis } = playbackHarness([voice("Local English", "en-US", { localService: true })]);
  controller.play(fullReply);
  clock.flush();
  synthesis.spoken[0].onboundary({ charIndex: 10 });
  clock.flush();

  assert.equal(synthesis.spoken.length, 2);
  assert.equal(synthesis.spoken[1].text, fullReply);
  assert.ok(synthesis.cancelCount >= 2);
  assert.ok(states.includes("restarting"));
});

test("stop cancels current playback without changing the saved mute preference", () => {
  const { clock, controller, states, synthesis } = playbackHarness([voice("Local English", "en-US", { localService: true })]);
  controller.play("Stop this response now.");
  clock.flush();
  controller.stop();
  assert.ok(synthesis.cancelCount >= 2);
  assert.equal(states.at(-1), "idle");
  assert.equal(speakerEnabledFromStored("on"), true);
});

test("speaker preference defaults on and preserves an explicit mute across refreshes", () => {
  assert.equal(speakerEnabledFromStored(null), true);
  assert.equal(speakerEnabledFromStored("on"), true);
  assert.equal(speakerEnabledFromStored("off"), false);
});

test("enabling after a muted response plays the latest complete response from character one", () => {
  const reply = "Hear this already-rendered assistant response from its first character.";
  const { clock, controller, synthesis } = playbackHarness([voice("Local English", "en-US", { localService: true })]);
  assert.equal(speakerToggleAction(true, reply), "play-latest");
  controller.play(reply);
  clock.flush();
  assert.equal(synthesis.spoken.length, 1);
  assert.equal(synthesis.spoken[0].text, reply);
});

test("enabling with no assistant response only enables future autoplay", () => {
  assert.equal(speakerToggleAction(true, ""), "enable-only");
  assert.equal(speakerToggleAction(true, null), "enable-only");
});

test("muting stops current speech and a replacement playback never overlaps it", () => {
  const { clock, controller, synthesis } = playbackHarness([voice("Local English", "en-US", { localService: true })]);
  controller.play("First spoken response.");
  clock.flush();
  assert.equal(speakerToggleAction(false, "First spoken response."), "stop");
  controller.stop();
  assert.equal(synthesis.activeUtterance, null);

  controller.play("Replay or re-enable starts a single new utterance.");
  clock.flush();
  assert.equal(synthesis.concurrentSpeaks, 0);
  assert.equal(synthesis.spoken.at(-1).text, "Replay or re-enable starts a single new utterance.");
});

test("replay uses a new complete utterance from the beginning", () => {
  const reply = "Replay this response from its opening word.";
  const { clock, controller, synthesis } = playbackHarness([voice("Local English", "en-US", { localService: true })]);
  controller.play(reply);
  clock.flush();
  controller.play(reply);
  clock.flush();
  assert.equal(synthesis.spoken.length, 2);
  assert.equal(synthesis.spoken[1].text, reply);
});
