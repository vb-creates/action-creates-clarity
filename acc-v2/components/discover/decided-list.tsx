import { clearDismissedFound, restoreFound } from "@/app/discover/actions";
import type { Candidate, CandidateStatus } from "@/lib/types";
import { CandidateAvatar, Score } from "./candidate-bits";
import { SubmitButton } from "./submit-button";

function RestoreForm({ id }: { id: number }) {
  return (
    <form action={restoreFound}>
      <input type="hidden" name="id" value={id} />
      <SubmitButton label="Restore" pendingLabel="Restoring..." className="btn btn-sm" />
    </form>
  );
}

/** Accepted or dismissed posts, newest first. */
export function DecidedList({ candidates, status }: { candidates: Candidate[]; status: Exclude<CandidateStatus, "new"> }) {
  if (candidates.length === 0) {
    return <p className="empty">{status === "accepted" ? "Nothing accepted yet." : "Nothing dismissed."}</p>;
  }
  return (
    <div className="card card-flush">
      {status === "dismissed" ? (
        <div className="card-head">
          <span className="small muted">Dismissed posts are kept so a scan does not show them again.</span>
          <form action={clearDismissedFound}>
            <SubmitButton label="Clear all" pendingLabel="Clearing..." className="btn btn-sm btn-ghost btn-danger" />
          </form>
        </div>
      ) : null}
      <div className="list">
        {candidates.map((candidate) => (
          <div key={candidate.id} className="list-item dc-decided">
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
              <div className="row">
                <a className="tiny" href={candidate.url} target="_blank" rel="noreferrer">
                  Open on X
                </a>
                {status === "dismissed" ? <RestoreForm id={candidate.id} /> : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
