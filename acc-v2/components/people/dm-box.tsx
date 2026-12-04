"use client";

import { useRef, useState, useTransition, type MouseEvent } from "react";
import { markDmSent, writeDmDrafts } from "@/app/people/actions";
import { DraftChoices, openOnModEnter } from "@/components/people/draft-choices";
import type { DmKind } from "@/components/people/kinds";
import { Kbd } from "@/components/people/person-bits";
import { dmLink } from "@/lib/links";

/** The working DM to one person: edit, copy and open X, then confirm it was sent. */
export function DmBox({
  fieldId,
  personId,
  kind,
  recipient,
  label,
  starters,
  canWriteDrafts,
}: {
  fieldId: string;
  personId: number;
  kind: DmKind;
  recipient: { xUserId: string; handle: string };
  label: string;
  starters: string[];
  canWriteDrafts: boolean;
}) {
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<string[]>([]);
  const [opened, setOpened] = useState(false);
  const [writing, startWriting] = useTransition();
  const primary = useRef<HTMLAnchorElement>(null);
  const empty = text.trim() === "";
  const hasDrafts = drafts.length > 0;

  function writeDrafts() {
    startWriting(async () => {
      const written = await writeDmDrafts(personId, kind);
      setDrafts(written);
      if (written.length > 0) setText((current) => current || written[0]);
    });
  }

  // Copying starts while this tab still has focus; the link itself opens X.
  function copyBeforeOpening(event: MouseEvent<HTMLAnchorElement>) {
    if (empty) {
      event.preventDefault();
      return;
    }
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setOpened(true);
  }

  return (
    <form className="stack-sm">
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="draftText" value={drafts[0] ?? ""} />
      <div className="row-between">
        <label className="label" htmlFor={fieldId}>
          {label}
        </label>
        <span className="pp-count" aria-live="polite">
          {text.length} characters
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
        placeholder="Write your message here."
      />

      <DraftChoices
        label={hasDrafts ? "Drafts in your voice" : "Ways to start"}
        choices={hasDrafts ? drafts : starters}
        text={text}
        onPick={setText}
      />

      <div className="row">
        <a
          ref={primary}
          className={empty ? "btn btn-primary pp-disabled" : "btn btn-primary"}
          href={dmLink(recipient, text)}
          target="_blank"
          rel="noopener noreferrer"
          aria-disabled={empty}
          data-hotkey="o"
          aria-keyshortcuts="o Control+Enter Meta+Enter"
          onClick={copyBeforeOpening}
        >
          Copy and open DMs <Kbd k="O" />
        </a>
        <button type="submit" className="btn" formAction={markDmSent} disabled={empty} data-hotkey="d" aria-keyshortcuts="d">
          I sent it <Kbd k="D" />
        </button>
        {canWriteDrafts ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={writeDrafts} disabled={writing}>
            {writing ? "Writing" : "Write drafts"}
          </button>
        ) : null}
      </div>
      {opened ? <p className="hint">Your message is copied. Send it on X, then come back and press D.</p> : null}
    </form>
  );
}
