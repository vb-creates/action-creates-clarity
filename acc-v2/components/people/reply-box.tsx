"use client";

import { useRef, useState, useTransition, type MouseEvent } from "react";
import { markReplySent, saveReplyDraft, skipTarget } from "@/app/people/actions";
import { DraftChoices, openOnModEnter } from "@/components/people/draft-choices";
import { Kbd } from "@/components/people/person-bits";
import { replyIntent } from "@/lib/links";

const REPLY_LIMIT = 280;

/** The working reply to one post: edit, open X with the text ready, then confirm it was sent. */
export function ReplyBox({
  fieldId,
  targetId,
  tweetId,
  savedDraft,
  choices,
  choicesLabel,
}: {
  fieldId: string;
  targetId: number;
  tweetId: string;
  savedDraft: string;
  choices: string[];
  choicesLabel: string;
}) {
  const [text, setText] = useState(savedDraft);
  const [opened, setOpened] = useState(false);
  const [, startSaving] = useTransition();
  const primary = useRef<HTMLAnchorElement>(null);
  const empty = text.trim() === "";

  // The save starts first; the link itself opens X, so no popup blocker gets in the way.
  function saveBeforeOpening(event: MouseEvent<HTMLAnchorElement>) {
    if (empty) {
      event.preventDefault();
      return;
    }
    startSaving(async () => {
      await saveReplyDraft(targetId, text);
    });
    setOpened(true);
  }

  return (
    <form className="stack-sm">
      <input type="hidden" name="targetId" value={targetId} />
      <div className="row-between">
        <label className="label" htmlFor={fieldId}>
          Your reply
        </label>
        <span className={text.length > REPLY_LIMIT ? "pp-count pp-count-over" : "pp-count"} aria-live="polite">
          {text.length} / {REPLY_LIMIT}
        </span>
      </div>
      <textarea
        id={fieldId}
        className="textarea pp-box"
        name="text"
        value={text}
        data-hotkey="e"
        aria-keyshortcuts="e"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => openOnModEnter(event, primary)}
        placeholder="Write your reply here."
      />

      <DraftChoices label={choicesLabel} choices={choices} text={text} onPick={setText} />

      <div className="row">
        <a
          ref={primary}
          className={empty ? "btn btn-primary pp-disabled" : "btn btn-primary"}
          href={replyIntent(tweetId, text)}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={empty}
          data-hotkey="o"
          aria-keyshortcuts="o Control+Enter Meta+Enter"
          onClick={saveBeforeOpening}
        >
          Reply on X <Kbd k="O" />
        </a>
        <button type="submit" className="btn" formAction={markReplySent} disabled={empty} data-hotkey="d" aria-keyshortcuts="d">
          I sent it <Kbd k="D" />
        </button>
        <button type="submit" className="btn btn-ghost" formAction={skipTarget} data-hotkey="x" aria-keyshortcuts="x">
          Skip <Kbd k="X" />
        </button>
      </div>
      {opened ? <p className="hint">Press Send on X, then come back and press D.</p> : null}
    </form>
  );
}
