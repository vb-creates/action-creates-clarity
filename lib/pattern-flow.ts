export function patternSteps(how: string): string[] {
  return how.split(/\s*→\s*/).map((part) => part.trim()).filter(Boolean);
}

const STEP_STOP = new Set(["what", "this", "that", "with", "from", "your", "have", "next", "then"]);

export type NoteLine = { source: "journal" | "notion" | "idea"; title: string; url: string; text: string };

export function noteLines(journalBodies: string[], pages: Array<{ title: string; url: string; body: string }>): NoteLine[] {
  const lines: NoteLine[] = [];
  for (const body of journalBodies) {
    for (const text of splitNote(body)) lines.push({ source: "journal", title: "Journal", url: "", text });
  }
  for (const page of pages) {
    for (const text of splitNote(page.body)) lines.push({ source: "notion", title: page.title.trim() || "Untitled", url: page.url.trim(), text });
  }
  return lines;
}

function splitNote(body: string): string[] {
  return body.split(/\n+/).map((line) => line.trim()).filter((line) => line.length >= 12);
}

export function linesForStep(step: string, lines: NoteLine[]): NoteLine[] {
  const keys = step.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 5 && !STEP_STOP.has(word));
  if (!keys.length) return [];
  const seen = new Set<string>();
  return lines.flatMap((line) => {
    const text = line.text.trim();
    if (!text || seen.has(text)) return [];
    if (!keys.some((word) => text.toLowerCase().includes(word))) return [];
    seen.add(text);
    return [line];
  });
}
