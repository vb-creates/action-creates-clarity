export type PeopleKeyMode = "reply" | "waiting" | "dm" | "review" | "network" | "comments" | "keep";

/** Single-letter People actions belong to the page, outside editors and focused controls. */
export function ignoresPeopleShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return true;
  return event.composedPath().some(node => node instanceof HTMLElement &&
    (node.isContentEditable || node.matches('input, textarea, select, button, a[href], [role="textbox"], [role="combobox"]')));
}

export function peopleKeyIntent(key: string, mode: PeopleKeyMode): string {
  const name = key.toLowerCase();
  if (name === "j" || name === "n") return "next";
  if (name === "b" || name === "k") return "back";
  if (name === "s") return "skip";
  if (name === "u") return "undo";
  if ((name === "d" || name === "i") && mode === "reply") return "replied";
  if (name === "t" && (mode === "reply" || mode === "waiting")) return "they_replied";
  if (name === "d" && mode === "dm") return "sent_dm";
  if (name === "d" && mode === "network") return "engaged";
  if (name === "d" && mode === "comments") return "comment_done";
  return "";
}
