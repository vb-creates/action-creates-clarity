import Link from "next/link";
import { getDb } from "@/lib/db";
import { all, str } from "@/lib/sql";
import type { StudyExample } from "@/lib/study";
import { studyFormats } from "@/lib/study-formats";
import { normalizePreferences } from "@/lib/write-controls";
import { cardCopy, parseCardDraft } from "@/lib/text-card";

const perPage = 8;

export function DraftHistory({ query, page }: { query: string; page: number }) {
  const db = getDb();
  const rows = all(db, `SELECT d.id, d.body, d.material_key, e.example, p.settings, s.sample
    FROM study_drafts d JOIN study_examples e USING(link)
    LEFT JOIN study_write_preferences p ON p.draft_id = d.id
    LEFT JOIN content_samples s ON s.cache_key = 'study-outline:' || d.id
    ORDER BY d.id DESC`);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = rows.flatMap(row => {
    const example: StudyExample = JSON.parse(str(row.example));
    const prefs = normalizePreferences(JSON.parse(str(row.settings) || "{}"));
    const format = prefs.format ? studyFormats[prefs.format].label : example.format;
    const body = str(row.body) || str(row.sample);
    const card = parseCardDraft(body);
    const preview = (card ? cardCopy(card) : body).replace(/\s+/g, " ").trim().slice(0, 110);
    const title = `#${row.id} · @${example.handle} · ${format}`;
    const searchable = [title, example.name, example.pattern, example.format, row.body, row.sample, row.material_key, prefs.subject,
      prefs.ideaId ? "Idea Bank #" + prefs.ideaId : ""].join(" ").toLowerCase();
    return terms.every(term => searchable.includes(term)) ? [{id: Number(row.id), title, preview, pattern: example.pattern}] : [];
  });
  const pages = Math.max(1, Math.ceil(matches.length / perPage));
  const current = Math.min(pages, Number.isSafeInteger(page) && page > 0 ? page : 1);
  const href = (n: number) => "/content?" + new URLSearchParams({tab: "history", q: query, page: String(n)});
  return <section className="card stack draft-history">
    <h2>Draft history</h2>
    <Link href="/content?tab=write#write-editor">Open main draft</Link>
    <form method="get" action="/content" role="search">
      <input type="hidden" name="tab" value="history" />
      <label className="field">Search outlines
        <input type="search" name="q" defaultValue={query} placeholder="Creator, format, draft text or #ID" />
      </label>
      <button className="btn" type="submit">Search</button>
      {query && <Link href="/content?tab=history">Clear</Link>}
    </form>
    <p className="hint">{matches.length} {matches.length === 1 ? "outline" : "outlines"}{pages > 1 && ` · Page ${current} of ${pages}`}</p>
    {matches.length ? <ul>{matches.slice((current - 1) * perPage, current * perPage).map(item =>
      <li key={item.id}><Link href={`/content?tab=write&outline=${item.id}#write-editor`}>{item.title}</Link>
        <p className="hint">{item.pattern}{item.preview && " · " + item.preview}</p></li>
    )}</ul> : <p>{query ? "No outlines match this search." : "No saved outlines yet."}</p>}
    {pages > 1 && <nav className="tool-row" aria-label="Draft history pages">
      {current > 1 && <Link href={href(current - 1)}>Previous</Link>}
      {current < pages && <Link href={href(current + 1)}>Next</Link>}
    </nav>}
  </section>;
}
