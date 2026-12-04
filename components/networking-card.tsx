import React from "react";
import Link from "next/link";
import { personCadenceAction } from "@/app/cadence/actions";
import { CopyButton } from "@/components/copy-button";
import type { NetworkingPerson } from "@/lib/networking";

export function NetworkingCard({ person, returnTo }: { person: NetworkingPerson; returnTo: string }) {
  return (
    <article className="person-card" id={`p-${person.id}`}>
      <div className="post-author">
        <div>
          <strong><Link href={`/people/${person.id}`}>{person.name}</Link></strong>
          <a className="handle" href={`https://x.com/${person.handle}`} target="_blank" rel="noreferrer">@{person.handle}</a>
        </div>
        <span className="pill">{person.statusText} · {person.stageText}</span>
      </div>
      {person.postUrl ? (
        <p><a href={person.postUrl} target="_blank" rel="noreferrer">{person.postUrl}</a></p>
      ) : null}
      {person.drafts.map((draft) => (
        <div className="stack" key={`${draft.id}-${draft.text.slice(0, 24)}`}>
          {draft.style ? <p className="hint">{draft.style}</p> : null}
          {draft.postUrl && draft.postUrl !== person.postUrl ? (
            <p><a href={draft.postUrl} target="_blank" rel="noreferrer">{draft.postUrl}</a></p>
          ) : null}
          <p className="post-body">{draft.text}</p>
          <form action={personCadenceAction} className="actions">
            <input type="hidden" name="personId" value={person.id} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <input type="hidden" name="draftId" value={draft.id} />
            <input type="hidden" name="draftText" value={draft.text} />
            <input type="hidden" name="postUrl" value={draft.postUrl} />
            <a className="btn primary" href={draft.href} target="_blank" rel="noreferrer">{draft.label}</a>
            {draft.showCopy ? <CopyButton text={draft.text} label="Copy draft" /> : null}
            <button className="btn" type="submit" name="intent" value="replied">I replied</button>
          </form>
        </div>
      ))}
      {person.starters.length ? (
        <details>
          <summary>Starters, not a finished reply</summary>
          <ul>
            {person.starters.map((item) => (
              <li key={item.key}><strong>{item.label}.</strong> {item.starter}</li>
            ))}
          </ul>
        </details>
      ) : null}
      <form action={personCadenceAction} className="actions">
        <input type="hidden" name="personId" value={person.id} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <button className="btn ghost" type="submit" name="intent" value="they_replied">They replied</button>
        <button className="btn ghost" type="submit" name="intent" value="opt_out">Opt-out</button>
      </form>
    </article>
  );
}
