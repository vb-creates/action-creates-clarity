"use client";

import { useState } from "react";
import { GOALS, type GoalKind } from "@/lib/types";

const GOAL_KINDS = Object.keys(GOALS) as GoalKind[];

/** The goal picker and its link field. The link label follows the chosen goal. */
export function GoalFields({ goalKind, goalLink }: { goalKind: GoalKind; goalLink: string }) {
  const [kind, setKind] = useState<GoalKind>(goalKind);

  return (
    <>
      <div className="choice-grid" role="radiogroup" aria-label="Goal">
        {GOAL_KINDS.map((option) => (
          <label key={option} className="choice ob-choice">
            <input
              type="radio"
              name="goalKind"
              value={option}
              checked={kind === option}
              onChange={() => setKind(option)}
            />
            <span className="strong">{GOALS[option].label}</span>
            <span className="hint">{GOALS[option].hint}</span>
          </label>
        ))}
      </div>
      <div className="field">
        <label htmlFor="goalLink">{GOALS[kind].linkLabel}</label>
        <input
          id="goalLink"
          name="goalLink"
          className="input"
          type="text"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          defaultValue={goalLink}
          placeholder="yoursite.com"
        />
        <p className="hint">Shared only when you make the ask. You can add it later.</p>
      </div>
    </>
  );
}
