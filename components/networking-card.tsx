import React from "react";
import Link from "next/link";
import { personCadenceAction } from "@/app/cadence/actions";
import { CopyButton } from "@/components/copy-button";
import type { NetworkingPerson } from "@/lib/networking";

export function NetworkingCard({ person, returnTo }: { person: NetworkingPerson; returnTo: string }) {
  return (
    <article className="person-card" id={`p-${person.id}`}>
      <div className="post-author">
        <span className="avatar">{person.name.slice(0, 1)}</span>
        <div>
          <strong><Link href={`/people/${person.id}`}>{person.name}</Link></strong>
          <a className="handle" href={`https://x.com/${person.handle}`} target="_blank" rel="noreferrer">@{person.handle}</a>
        </div>
        <span className="pill">{person.statusText} · {person.stageText}</span>
      </div>
      {person.postUrl ? (
        <p><a href={person.postUrl} target="_blank" rel="noreferrer">{person.postUrl}</a></p>
      ) : null}
      {person.draft ? <p className="post-body">{person.draft}</p> : null}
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
      <div className="actions">
        {person.primaryHref ? (
          <a className="btn primary" href={person.primaryHref} target="_blank" rel="noreferrer">{person.primaryLabel}</a>
        ) : null}
        {person.showCopy && person.draft ? <CopyButton text={person.draft} label="Copy draft" /> : null}
      </div>
      <form action={personCadenceAction} className="actions">
        <input type="hidden" name="personId" value={person.id} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <input name="replyUrl" type="url" placeholder="Link to your reply, optional" aria-label="Reply link" />
        <button className="btn" type="submit" name="intent" value="replied">I replied</button>
        <button className="btn ghost" type="submit" name="intent" value="they_replied">They replied</button>
        <button className="btn ghost" type="submit" name="intent" value="opt_out">Opt-out</button>
      </form>
    </article>
  );
}
