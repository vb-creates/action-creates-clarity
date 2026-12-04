import Link from "next/link";
import { acceptFound, dismissFound } from "@/app/discover/actions";
import { ageLabel, compactNumber } from "@/lib/discover";
import { profileUrl } from "@/lib/links";
import type { Candidate } from "@/lib/types";
import { CandidateAvatar, Score } from "./candidate-bits";
import { ScrollToCurrent } from "./scroll-to-current";
import { SubmitButton } from "./submit-button";

const LIST_ID = "dc-found";

function hrefFor(candidate: Candidate): string {
  return `/discover?c=${candidate.id}`;
}

function CandidateRow({ candidate, selected }: { candidate: Candidate; selected: boolean }) {
  return (
    <Link href={hrefFor(candidate)} scroll={false} className="list-item" aria-current={selected ? "true" : undefined}>
      <CandidateAvatar candidate={candidate} size="sm" />
      <div className="grow stack-sm dc-row-body">
        <div className="row-between dc-row-head">
          <span className="truncate grow">
            <span className="strong">{candidate.name || candidate.handle}</span>{" "}
            <span className="person-handle">@{candidate.handle}</span>
          </span>
          <Score value={candidate.score} />
        </div>
        <p className="clamp-2 small">{candidate.text}</p>
        {candidate.reasons.length > 0 ? <p className="tiny muted truncate">{candidate.reasons.join(" · ")}</p> : null}
      </div>
    </Link>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="stat">
      <span className="dc-stat-num num">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

/** Scanned posts come with real numbers. Pasted ones only know when they were posted. */
function AuthorStats({ candidate, now }: { candidate: Candidate; now: Date }) {
  const scanned = candidate.topic !== "";
  const posted = candidate.postedAt ? ageLabel(candidate.postedAt, now) : "";
  if (!scanned) {
    const when = posted ? `Posted ${posted}. ` : "";
    return <p className="small muted">{when}You pasted this link, so there are no numbers for it.</p>;
  }
  return (
    <div className="dc-stats">
      <Stat label="Followers" value={compactNumber(candidate.followers)} />
      <Stat label="Likes" value={compactNumber(candidate.likes)} />
      <Stat label="Replies" value={compactNumber(candidate.replies)} />
      <Stat label="Reposts" value={compactNumber(candidate.reposts)} />
      <Stat label="Posted" value={posted || "Unknown"} />
    </div>
  );
}

function StepLink({ to, label, hotkey }: { to: Candidate | undefined; label: string; hotkey: string }) {
  const hint = <span className="kbd">{hotkey.toUpperCase()}</span>;
  if (!to) {
    return (
      <span className="btn btn-sm btn-ghost" aria-disabled="true">
        {label} {hint}
      </span>
    );
  }
  return (
    <Link href={hrefFor(to)} scroll={false} className="btn btn-sm btn-ghost" data-hotkey={hotkey}>
      {label} {hint}
    </Link>
  );
}

function Detail({
  candidate,
  previous,
  next,
  position,
  total,
  now,
}: {
  candidate: Candidate;
  previous: Candidate | undefined;
  next: Candidate | undefined;
  position: number;
  total: number;
  now: Date;
}) {
  return (
    <section className="split-pane dc-pane" data-hotkey-scope="active" aria-label="Selected post">
      <div className="card">
        <div className="row-between">
          <span className="tiny muted num">
            {position} of {total}
          </span>
          <div className="row-tight">
            <StepLink to={previous} label="Previous" hotkey="k" />
            <StepLink to={next} label="Next" hotkey="j" />
          </div>
        </div>

        <div className="row">
          <CandidateAvatar candidate={candidate} size="lg" />
          <div className="grow">
            <p className="person-name">{candidate.name || candidate.handle}</p>
            <a className="person-handle" href={profileUrl(candidate.handle)} target="_blank" rel="noreferrer">
              @{candidate.handle}
            </a>
          </div>
          <Score value={candidate.score} />
        </div>

        <p className="quote">{candidate.text}</p>

        {candidate.reasons.length > 0 ? (
          <div className="row">
            {candidate.reasons.map((reason) => (
              <span key={reason} className="pill">
                {reason}
              </span>
            ))}
          </div>
        ) : null}

        <AuthorStats candidate={candidate} now={now} />
        {candidate.topic ? <p className="tiny muted">Found searching for {candidate.topic}.</p> : null}

        <div className="row dc-actions">
          <form action={acceptFound}>
            <input type="hidden" name="id" value={candidate.id} />
            <SubmitButton label="Accept" pendingLabel="Adding..." hotkey="a" className="btn btn-primary" />
          </form>
          <form action={dismissFound}>
            <input type="hidden" name="id" value={candidate.id} />
            <SubmitButton label="Dismiss" pendingLabel="Dismissing..." hotkey="x" />
          </form>
          <a className="btn" href={candidate.url} target="_blank" rel="noreferrer" data-hotkey="o">
            Open on X <span className="kbd">O</span>
          </a>
        </div>
        <p className="tiny muted">Accept adds @{candidate.handle} to People with this post ready for your reply.</p>
      </div>
    </section>
  );
}

/** The ranked list on the left, the selected post on the right. */
export function Triage({ candidates, selectedId, now }: { candidates: Candidate[]; selectedId: number; now: Date }) {
  const index = Math.max(0, candidates.findIndex((candidate) => candidate.id === selectedId));
  const selected = candidates[index];

  return (
    <div className="split dc-split">
      <div className="card card-flush">
        <div id={LIST_ID} className="list dc-list">
          {candidates.map((candidate) => (
            <CandidateRow key={candidate.id} candidate={candidate} selected={candidate.id === selected.id} />
          ))}
        </div>
      </div>
      <Detail
        candidate={selected}
        previous={candidates[index - 1]}
        next={candidates[index + 1]}
        position={index + 1}
        total={candidates.length}
        now={now}
      />
      <ScrollToCurrent listId={LIST_ID} selected={selected.id} />
    </div>
  );
}
