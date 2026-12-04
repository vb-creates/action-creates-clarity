"use client";

import { useState, type KeyboardEvent } from "react";
import { dismissPost, markPosted, savePostText } from "@/app/write/actions";
import { postIntent } from "@/lib/links";
import "@/app/write/write.css";

const LIMIT = 280;

function Kbd({ k }: { k: string }) {
  return <span className="kbd">{k}</span>;
}

/**
 * Numbered chips for the draft options, plus Next draft (C) cycling through them.
 * Picking never focuses the box, so pressing C again keeps cycling instead of typing.
 */
function DraftChips({ label, options, text, onPick }: { label: string; options: string[]; text: string; onPick: (text: string) => void }) {
  const current = options.indexOf(text);
  const next = options[(current + 1) % options.length];
  return (
    <div className="wr-chips" role="group" aria-label={label}>
      <span className="tiny muted">{label}</span>
      {options.map((option, index) => (
        <button
          key={index}
          type="button"
          className="wr-chip"
          aria-pressed={index === current}
          title={option}
          onClick={() => onPick(option)}
        >
          <span className="wr-chip-num">{index + 1}</span>
          <span className="truncate">{option}</span>
        </button>
      ))}
      <button type="button" className="btn btn-ghost btn-sm" data-hotkey="c" aria-keyshortcuts="c" onClick={() => onPick(next)}>
        Next draft <Kbd k="C" />
      </button>
    </div>
  );
}

/**
 * One editable post draft. ACC only opens X with the text ready; the user presses Post there.
 * `choices` are the other drafts made from the same note; `openers` are sentence starters
 * offered while the box is empty.
 */
export function PostEditor({
  id,
  initialText,
  choices,
  openers,
}: {
  id: number;
  initialText: string;
  choices: string[];
  openers: string[];
}) {
  const [text, setText] = useState(initialText);
  const [linkOpen, setLinkOpen] = useState(false);
  const [openedX, setOpenedX] = useState(false);

  const textId = `post-text-${id}`;
  const urlId = `post-url-${id}`;
  const empty = text.trim() === "";
  const over = text.length > LIMIT;
  const showOpeners = openers.length > 0 && (empty || openers.includes(text));

  async function postOnX() {
    if (empty) return;
    // The tab is opened during the key press or tap, before the save, so popup blockers allow it.
    const tab = window.open("", "_blank");
    try {
      await savePostText(id, text);
    } finally {
      if (tab) {
        tab.opener = null;
        tab.location.href = postIntent(text);
        setOpenedX(true);
      }
    }
  }

  /** ⌘Enter or Ctrl+Enter in the box opens X for this draft, not another one on the page. */
  function onTextKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!(event.metaKey || event.ctrlKey) || event.key !== "Enter") return;
    event.preventDefault();
    event.stopPropagation();
    void postOnX();
  }

  return (
    <form className="card" action={markPosted}>
      <input type="hidden" name="id" value={id} />

      <div className="field">
        <div className="row-between">
          <label htmlFor={textId} className="label">
            Your post
          </label>
          <span className={over ? "wr-count wr-count-over" : "wr-count"} aria-live="polite">
            {text.length} / {LIMIT}
          </span>
        </div>
        <textarea
          id={textId}
          name="text"
          className="textarea"
          value={text}
          data-hotkey="e"
          aria-keyshortcuts="e"
          placeholder="Write your post here."
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onTextKeyDown}
        />
      </div>

      {choices.length > 1 && <DraftChips label="Drafts" options={choices} text={text} onPick={setText} />}
      {choices.length <= 1 && showOpeners && <DraftChips label="Start with" options={openers} text={text} onPick={setText} />}

      <div className="row">
        <button
          type="button"
          className="btn btn-primary"
          onClick={postOnX}
          disabled={empty}
          data-hotkey="o"
          aria-keyshortcuts="o Control+Enter Meta+Enter"
        >
          Post on X <Kbd k="O" />
        </button>
        <button type="submit" className="btn" disabled={empty} data-hotkey="d" aria-keyshortcuts="d">
          I posted it <Kbd k="D" />
        </button>
        <button
          type="submit"
          className="btn btn-ghost"
          formAction={dismissPost}
          formNoValidate
          data-hotkey="x"
          aria-keyshortcuts="x"
        >
          Dismiss <Kbd k="X" />
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          aria-expanded={linkOpen}
          aria-controls={urlId}
          onClick={() => setLinkOpen(!linkOpen)}
        >
          Add the link
        </button>
      </div>

      {openedX && <p className="hint">X is open in a new tab with your text. Press Post there, then press D here.</p>}

      <div className="field" hidden={!linkOpen}>
        <label htmlFor={urlId}>Link to your post (optional)</label>
        <input id={urlId} name="url" type="url" className="input" placeholder="https://x.com/you/status/..." />
      </div>
    </form>
  );
}
