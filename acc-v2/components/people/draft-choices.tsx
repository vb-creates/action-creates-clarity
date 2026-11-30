"use client";

import type { KeyboardEvent, RefObject } from "react";
import { Kbd } from "@/components/people/person-bits";

/**
 * Draft options as small numbered chips, plus Next draft (C) which cycles through them.
 * The chip matching the text in the box is marked. Picking never focuses the box, so
 * pressing C again keeps cycling instead of typing.
 */
export function DraftChoices({
  label,
  choices,
  text,
  onPick,
}: {
  label: string;
  choices: string[];
  text: string;
  onPick: (text: string) => void;
}) {
  if (choices.length === 0) return null;
  const current = choices.indexOf(text);
  const next = choices[(current + 1) % choices.length];

  return (
    <div className="pp-chips" role="group" aria-label={label}>
      <span className="tiny muted">{label}</span>
      {choices.map((choice, index) => (
        <button
          key={index}
          type="button"
          className="pp-chip"
          aria-pressed={index === current}
          title={choice}
          onClick={() => onPick(choice)}
        >
          <span className="pp-chip-num">{index + 1}</span>
          <span className="pp-chip-text">{choice}</span>
        </button>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" data-hotkey="c" aria-keyshortcuts="c" onClick={() => onPick(next)}>
        Next draft <Kbd k="C" />
      </button>
    </div>
  );
}

/**
 * ⌘Enter or Ctrl+Enter in the text box clicks the primary link, like O outside the box.
 * Stopping the event keeps the global handler from firing another ⌘Enter target on the page.
 */
export function openOnModEnter(event: KeyboardEvent<HTMLTextAreaElement>, link: RefObject<HTMLAnchorElement | null>) {
  if (!(event.metaKey || event.ctrlKey) || event.key !== "Enter") return;
  event.preventDefault();
  event.stopPropagation();
  link.current?.click();
}
