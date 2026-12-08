"use client";

import { useState } from "react";
import { checkInAction } from "@/app/work-actions";

type SpeechRec = {
  lang: string;
  start: () => void;
  onresult: ((event: { results: Array<Array<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
};

export function CheckIn({ recap }: { recap: string }) {
  const [mode, setMode] = useState<"idle" | "type">("idle");
  const [text, setText] = useState("");
  const [listening, setListening] = useState(false);
  const [note, setNote] = useState("");

  function startListening() {
    const w = window as Window & { SpeechRecognition?: new () => SpeechRec; webkitSpeechRecognition?: new () => SpeechRec };
    const Rec = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!Rec) {
      setNote("This browser has no speech recognition. Type instead.");
      setMode("type");
      return;
    }
    const rec = new Rec();
    rec.lang = "en-US";
    rec.onresult = (event) => {
      setText(event.results[0]?.[0]?.transcript || "");
      setListening(false);
      setMode("type");
    };
    rec.onerror = () => {
      setListening(false);
      setNote("Didn't catch that.");
      setMode("type");
    };
    setListening(true);
    setNote("");
    rec.start();
  }

  return (
    <div className="checkin" id="checkin">
      <p className="recap">{recap}</p>
      <button className="speak" type="button" onClick={startListening}>
        <Mic />
        {listening ? "Listening…" : "Speak to me"}
      </button>
      <button className="type-link" type="button" onClick={() => setMode("type")}>Type to me</button>
      {note ? <p className="hint">{note}</p> : null}
      {mode === "type" || text ? (
        <form action={checkInAction} className="checkin-form stack">
          <input type="hidden" name="mode" value="type" />
          <textarea name="transcript" rows={4} value={text} onChange={(event) => setText(event.target.value)} required aria-label="What's on your mind" placeholder="What's on your mind, and what did you learn?" />
          <button className="btn primary" type="submit">Save</button>
        </form>
      ) : null}
    </div>
  );
}

function Mic() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M12 14a3 3 0 0 0 3-3V6a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2z" />
    </svg>
  );
}
