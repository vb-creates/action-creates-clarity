import type { Candidate } from "@/lib/people-workspace/types";
export function CandidateAvatar({ candidate, size }: {
    candidate: Candidate;
    size?: "sm" | "lg";
}) {
    const className = size ? `avatar avatar-${size}` : "avatar";
    if (candidate.avatarUrl) {
        return <img className={className} src={candidate.avatarUrl} alt="" referrerPolicy="no-referrer"/>;
    }
    return (<span className={className} aria-hidden="true">
      {(candidate.name || candidate.handle).charAt(0).toUpperCase()}
    </span>);
}
export function Score({ value }: {
    value: number;
}) {
    const tone = value >= 70 ? " score-high" : value >= 45 ? " score-mid" : "";
    return (<span className={`score${tone}`} title="How good a post this is to reply to, out of 100">
      {value}
    </span>);
}
