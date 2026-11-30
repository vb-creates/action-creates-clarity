import type { DB } from "../db";
import { all, str } from "../sql";
import { peopleSnapshot } from "./store";
import { STAGE_LABELS } from "./types";
export type SearchHit = {
    href: string;
    label: string;
    hint: string;
};
export function localSearch(db: DB, query: string): SearchHit[] {
    const q = query.trim().toLowerCase().slice(0, 120);
    if (q.length < 2)
        return [];
    const hits: SearchHit[] = [];
    for (const p of peopleSnapshot(db))
        if ([p.name, p.handle, p.note].join(" ").toLowerCase().includes(q))
            hits.push({ href: "/people/" + p.id, label: (p.name || p.handle) + " @" + p.handle, hint: STAGE_LABELS[p.state.stage] });
    const sources = [
        { sql: "SELECT id,body text,day label FROM content_journal", href: "/content?tab=journal&entry=", hint: "Journal" },
        { sql: "SELECT id,text,text label FROM content_ideas", href: "/content?tab=journal", hint: "Idea Bank" },
        { sql: "SELECT id,body text,body label FROM study_drafts", href: "/content?tab=write&outline=", hint: "Study draft" },
        { sql: "SELECT id,topic text,topic label FROM article_projects", href: "/content?tab=write&article=", hint: "Article" },
    ];
    for (const s of sources)
        for (const row of all(db, s.sql))
            if ((str(row.text) + " " + str(row.label)).toLowerCase().includes(q))
                hits.push({ href: s.hint === "Idea Bank" ? s.href : s.href + row.id, label: str(row.label).slice(0, 80) || s.hint + " #" + row.id, hint: s.hint });
    return hits.slice(0, 30);
}
