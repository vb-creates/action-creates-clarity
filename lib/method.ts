import type { DB } from "./db";
import { getDirection } from "./onboarding";
import { ACC_METHOD } from "./seed";
import { getSetting } from "./sql";
import type { SourceHit } from "./knowledge";

export type MethodLibrary = {
  id: "acc" | "influences";
  sources: (db: DB) => SourceHit[];
};

type PublicInfluence = {
  match: RegExp;
  title: string;
  excerpt: string;
};

// Formats, topics, and principles from posts these people have published.
// No paid courses, no private notes, no copied sentences.
const PUBLIC_INFLUENCES: PublicInfluence[] = [
  {
    match: /dan koe/i,
    title: "Dan Koe, public posts",
    excerpt: `Public patterns from posts Dan Koe has published. Not from a course, a transcript library, or a private page.
Formats: one idea, a concrete scene from a real week, then the lesson. Sometimes a question pointed at the reader's own week.
Topics he returns to in public: focus, writing in public, a one-person business, and attention.
Principles: name a specific action and keep the sentences plain. Do not copy his wording. Use the shape only when the check-in already has the detail.`,
  },
];

export const accLibrary: MethodLibrary = {
  id: "acc",
  sources() {
    return [
      {
        title: "ACC method",
        notionId: "method:acc",
        kind: "method",
        excerpt: ACC_METHOD,
      },
    ];
  },
};

export function influenceSources(db: DB): SourceHit[] {
  const names = getDirection(db).influences;
  const hits: SourceHit[] = [];
  for (const name of names) {
    const found = PUBLIC_INFLUENCES.find((item) => item.match.test(name));
    if (!found) continue;
    hits.push({
      title: found.title,
      notionId: `method:${name.toLowerCase()}`,
      kind: "method",
      excerpt: found.excerpt,
    });
  }
  return hits;
}

export function activeLibrary(db: DB): MethodLibrary {
  if (getSetting(db, "method_library") === "acc") return accLibrary;
  const extra = influenceSources(db);
  if (!extra.length) return accLibrary;
  return {
    id: "influences",
    sources() {
      return extra;
    },
  };
}

export function methodText(db: DB): string {
  return activeLibrary(db)
    .sources(db)
    .map((source) => source.excerpt)
    .join("\n\n");
}

export function methodSources(db: DB, terms: string[]): SourceHit[] {
  return activeLibrary(db)
    .sources(db)
    .filter((source) => {
      if (!terms.length) return false;
      const hay = `${source.title} ${source.excerpt}`.toLowerCase();
      return terms.some((term) => hay.includes(term));
    });
}
