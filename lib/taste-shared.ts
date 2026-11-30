export const SKIP_REASONS = [
  "Boring post",
  "Off-topic",
  "Irrelevant person",
  "Selling something",
  "Too big",
  "Too small",
  "Never show this person",
] as const;

export const SKIP_GROUPS = [
  {
    id: "post",
    label: "Skip this post",
    detail: "This post is not worth a reply. They can come back with a different one.",
    reasons: ["Boring post", "Off-topic"],
  },
  {
    id: "person",
    label: "Not this person",
    detail: "Leave them out of discovery until you allow them again.",
    reasons: ["Irrelevant person", "Selling something", "Too big", "Too small"],
  },
  {
    id: "block",
    label: "Never show",
    detail: "A safety block. They stay out until you unblock them in Settings.",
    reasons: ["Never show this person"],
  },
] as const;

export type SkipScope = "post" | "person" | "block";

export function skipScope(reason: string): SkipScope {
  if (reason === "Never show this person") return "block";
  if (reason === "Boring post" || reason === "Off-topic" || reason === "") return "post";
  return "person";
}
