export const REVIEW_REASON_MAX = 1_000;

export function reviewReasonLength(reason:string) {
  return Array.from(reason).length;
}

export function generalFeedbackDefault(source:string) {
  return source==="all" || source==="auto";
}
