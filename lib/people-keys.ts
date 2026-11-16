export type PeopleKeyMode = "reply" | "waiting" | "dm" | "review";

export function peopleKeyIntent(key: string, mode: PeopleKeyMode): string {
  const name = key.toLowerCase();
  if (name === "j" || name === "n") return "next";
  if (name === "b" || name === "k") return "back";
  if (name === "s") return "skip";
  if (name === "u") return "undo";
  if (name === "d" && mode === "reply") return "replied";
  if (name === "d" && mode === "dm") return "sent_dm";
  return "";
}
