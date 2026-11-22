"use client";

import { useState } from "react";

type Choice = { id: string; label: string };

export function WeekChoices({
  testOptions,
  stopOptions,
  testNext,
  stop,
  note,
}: {
  testOptions: Choice[];
  stopOptions: Choice[];
  testNext: string;
  stop: string;
  note: string;
}) {
  const [test, setTest] = useState(testNext);
  const [stopped, setStopped] = useState(stop);
  const other = test === "other" || stopped === "other";
  return (
    <>
      {testOptions.length ? (
        <label className="field">One thing I'll test next week
          <select name="testNext" value={test} onChange={(event) => setTest(event.target.value)}>
            <option value="">Choose from this week</option>
            {testOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            <option value="other">Other</option>
          </select>
        </label>
      ) : <p>Nothing beat his usual, so there is no test to pick.</p>}
      {stopOptions.length ? (
        <label className="field">What I'll stop doing
          <select name="stop" value={stopped} onChange={(event) => setStopped(event.target.value)}>
            <option value="">Choose from this week</option>
            {stopOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            <option value="other">Other</option>
          </select>
        </label>
      ) : <p>Nothing under his usual to stop.</p>}
      {other ? <label className="field">Other<input name="note" defaultValue={note} /></label> : <input type="hidden" name="note" value="" />}
    </>
  );
}
