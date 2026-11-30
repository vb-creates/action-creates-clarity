"use client";

import { useState } from "react";

const MAX_TOPICS = 5;

const SUGGESTIONS = [
  "AI",
  "startups",
  "building in public",
  "indie hacking",
  "SaaS",
  "marketing",
  "writing",
  "design",
  "coding",
  "productivity",
  "freelancing",
  "sales",
  "e-commerce",
  "personal finance",
  "investing",
  "careers",
  "leadership",
  "health and fitness",
  "creator economy",
  "no-code",
];

function sameTopic(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Tap to pick up to five topics, or add your own. Submits as one comma separated `topics` field. */
export function TopicPicker({ topics }: { topics: string[] }) {
  const [picked, setPicked] = useState(topics);
  const [custom, setCustom] = useState("");

  const full = picked.length >= MAX_TOPICS;
  const isPicked = (topic: string) => picked.some((item) => sameTopic(item, topic));
  const options = [...SUGGESTIONS, ...picked.filter((topic) => !SUGGESTIONS.some((s) => sameTopic(s, topic)))];

  function toggle(topic: string) {
    if (isPicked(topic)) setPicked(picked.filter((item) => !sameTopic(item, topic)));
    else if (!full) setPicked([...picked, topic]);
  }

  function addCustom() {
    const topic = custom.trim().replace(/,/g, " ");
    if (topic && !isPicked(topic) && !full) setPicked([...picked, topic]);
    setCustom("");
  }

  return (
    <div className="field">
      <span className="label" id="topics-label">
        Topics
      </span>
      <input type="hidden" name="topics" value={picked.join(", ")} />
      <div className="ob-chips" role="group" aria-labelledby="topics-label">
        {options.map((topic) => (
          <button
            key={topic}
            type="button"
            className="ob-chip"
            aria-pressed={isPicked(topic)}
            disabled={full && !isPicked(topic)}
            onClick={() => toggle(topic)}
          >
            {topic}
          </button>
        ))}
      </div>
      <div className="row">
        <input
          className="input grow"
          aria-label="Add your own topic"
          placeholder="Add your own"
          value={custom}
          disabled={full}
          onChange={(event) => setCustom(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            addCustom();
          }}
        />
        <button type="button" className="btn btn-sm" onClick={addCustom} disabled={full || !custom.trim()}>
          Add
        </button>
      </div>
      <p className="hint">
        {picked.length} of {MAX_TOPICS} picked. Tap a topic again to remove it.
      </p>
    </div>
  );
}
