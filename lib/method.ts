import type { DB } from "./db";
import { listKnowledge, type SourceHit } from "./knowledge";
import { getDirection } from "./onboarding";
import { ACC_METHOD, WRITING_PAGE_ID, WRITING_SEED } from "./seed";
import { getSetting } from "./sql";

export type MethodLibrary = {
  id: "acc" | "founder";
  sources: (db: DB) => SourceHit[];
};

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

export const founderLibrary: MethodLibrary = {
  id: "founder",
  sources(db) {
    const writing = listKnowledge(db).filter((page) => page.kind === "writing");
    const extra: SourceHit[] = writing.length
      ? writing.map((page) => ({
          title: page.title,
          notionId: page.notionId,
          kind: "method",
          excerpt: page.body.slice(0, 700),
        }))
      : [
          {
            title: "Dan Koe Writing Intelligence",
            notionId: WRITING_PAGE_ID,
            kind: "method",
            excerpt: WRITING_SEED,
          },
        ];
    return [...accLibrary.sources(db), ...extra];
  },
};

const libraries: Record<MethodLibrary["id"], MethodLibrary> = {
  acc: accLibrary,
  founder: founderLibrary,
};

export function activeLibrary(db: DB): MethodLibrary {
  const chosen = getSetting(db, "method_library");
  if (chosen === "acc" || chosen === "founder") return libraries[chosen];
  const name = getDirection(db).name.trim();
  if (name && !/^vb$/i.test(name)) return accLibrary;
  return founderLibrary;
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
