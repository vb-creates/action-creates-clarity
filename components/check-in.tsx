"use client";

import { useState } from "react";
import { checkInAction } from "@/app/work-actions";

type SpeechRec = {
  lang: string;
  start: () => void;
  onresult: ((event: { results: Array<Array<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
};

export function CheckIn({ greeting, acknowledgement }: { greeting: string; acknowledgement: string }) {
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
    <div className="checkin">
      {greeting ? <p className="greeting">{greeting}</p> : null}
      <button className="speak" type="button" onClick={startListening}>
        {listening ? "Listening…" : "Speak to me"}
      </button>
      <button className="type-link" type="button" onClick={() => setMode("type")}>Type to me</button>
      {note ? <p className="hint">{note}</p> : null}
      {acknowledgement ? <p className="ack">{acknowledgement}</p> : null}
      {mode === "type" || text ? (
        <form action={checkInAction} className="checkin-form stack">
          <input type="hidden" name="mode" value="type" />
          <textarea name="transcript" rows={5} value={text} onChange={(event) => setText(event.target.value)} required aria-label="What's on your mind" placeholder="What's on your mind, and what did you learn?" />
          <button className="btn primary" type="submit">Save</button>
        </form>
      ) : null}
    </div>
  );
}
