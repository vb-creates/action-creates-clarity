import Link from "next/link";
import { countCandidates, listCandidates } from "@/lib/discover";
import type { Candidate } from "@/lib/types";

const SHOWN = 3;

function scoreClass(score: number): string {
  if (score >= 70) return "score score-high";
  if (score >= 40) return "score score-mid";
  return "score";
}

function CandidateRow({ candidate }: { candidate: Candidate }) {
  return (
    <Link href={`/discover?c=${candidate.id}`} className="list-item qu-found">
      <span className={scoreClass(candidate.score)}>{candidate.score}</span>
      <span className="grow">
        <span className="person-handle truncate qu-block">@{candidate.handle}</span>
        <span className="small truncate qu-block">{candidate.text}</span>
      </span>
    </Link>
  );
}

/** The best posts Discover found, so the next reply is one click away. */
export function FoundForYou() {
  const candidates: Candidate[] = listCandidates("new").slice(0, SHOWN);
  const total = countCandidates("new");
  const more = total - candidates.length;

  return (
    <section className="card card-flush" aria-label="Found for you">
      <div className="card-head">
        <h2 className="card-title">
          Found for you {total > 0 && <span className="count">{total}</span>}
        </h2>
        <Link href="/discover" className="small">
          {more > 0 ? `${more} more in Discover` : "Open Discover"}
        </Link>
      </div>
      {candidates.length > 0 ? (
        <div className="list">
          {candidates.map((candidate) => (
            <CandidateRow key={candidate.id} candidate={candidate} />
          ))}
        </div>
      ) : (
        <p className="muted small qu-note">Nothing new yet. Scan or paste links in Discover.</p>
      )}
    </section>
  );
}
