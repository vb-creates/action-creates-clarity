"use client";

import { useEffect, useState } from "react";
import { checkInAction } from "@/app/work-actions";

type SpeechRec = {
  lang: string;
  start: () => void;
  onresult: ((event: { results: Array<Array<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
};

export function CheckIn({
  greeting,
  acknowledgement,
  speakNow,
}: {
  greeting: string;
  acknowledgement: string;
  speakNow: boolean;
}) {
  const [mode, setMode] = useState<"idle" | "type">("idle");
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [fromSpeech, setFromSpeech] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!speakNow || !acknowledgement) return;
    speak(acknowledgement);
  }, [speakNow, acknowledgement]);

  function speak(value: string) {
    if (typeof window === "undefined" || !window.speechSynthesis) return;
    const utterance = new SpeechSynthesisUtterance(value);
    utterance.lang = "en-US";
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  function startListening() {
    const w = window as Window & { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setNote("This browser has no English speech recognition. Type instead.");
      setMode("type");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-US";
    rec.onresult = (event) => {
      const said = event.results[0]?.[0]?.transcript || "";
      setText(said);
      setFromSpeech(true);
      setListening(false);
      setMode("type");
    };
    rec.onerror = () => {
      setListening(false);
      setNote("Didn't catch that. Try again, or type.");
      setMode("type");
    };
    setListening(true);
    setNote("");
    rec.start();
  }

  return (
    <div className="checkin">
      <p className="greeting">{greeting}</p>
      <button className="btn quiet" type="button" onClick={() => speak(greeting)}>Hear this</button>
      <button className="speak" type="button" onClick={startListening}>
        {listening ? "Listening…" : "Speak to me"}
      </button>
      <button className="type-link" type="button" onClick={() => setMode("type")}>Type to me</button>
      {note ? <p className="hint">{note}</p> : null}
      {acknowledgement ? <p className="ack">{acknowledgement}</p> : null}
      {mode === "type" || text ? (
        <form action={checkInAction} className="checkin-form stack">
          <input type="hidden" name="mode" value={fromSpeech ? "speak" : "type"} />
          <label className="field">
            <span>What's on your mind, and what did you learn?</span>
            <textarea name="transcript" rows={6} value={text} onChange={(event) => setText(event.target.value)} required />
          </label>
          <button className="btn primary" type="submit">Save today's check-in</button>
        </form>
      ) : null}
    </div>
  );
}
