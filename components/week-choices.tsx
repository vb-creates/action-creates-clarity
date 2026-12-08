"use client";

import { useState } from "react";

type Choice = { id: string; label: string };
type Question = { id: string; prompt: string; options: Choice[] };

export function WeekChoices({
  questions,
  answers,
  notes,
}: {
  questions: Question[];
  answers: Record<string, string>;
  notes: Record<string, string>;
}) {
  const [picked, setPicked] = useState(answers);
  return (
    <>
      {questions.map((question) => (
        <div key={question.id} className="stack week-choices">
          <label className="field">{question.prompt}
            <select name={`answer_${question.id}`} value={picked[question.id] || ""} onChange={(event) => setPicked({ ...picked, [question.id]: event.target.value })}>
              <option value="">Choose from this week</option>
              {question.options.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              <option value="other">Other</option>
            </select>
          </label>
          {picked[question.id] === "other" ? <label className="field">Other<input name={`note_${question.id}`} defaultValue={notes[question.id] || ""} /></label> : null}
        </div>
      ))}
    </>
  );
}
