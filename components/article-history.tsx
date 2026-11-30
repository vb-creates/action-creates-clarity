import React from "react";
import Link from "next/link";
import { getDb } from "@/lib/db";
import type { ArticleResume } from "@/lib/article-status";
import { searchArticles } from "@/lib/article-store";

export function ArticleHistoryList({ query, total, items }: { query: string; total: number; items: ArticleResume[] }) {
  return <section className="card stack">
    <h2>Article projects</h2>
    <p className="hint">{total} {total === 1 ? "project" : "projects"}{total > items.length ? ` · showing ${items.length}` : ""}</p>
    {items.length ? <ul>{items.map((item) => <li key={item.id}>
      <Link href={`/content?tab=journal&article=${item.id}`}>{item.topic || "Untitled"} · {item.status}</Link>
      <p className="hint">{item.intendedDate} · {item.answered} answered · <Link href={`/content?tab=write&article=${item.id}`}>Open the draft</Link></p>
    </li>)}</ul> : <p>{query ? "No article projects match this search." : "No article projects yet."}</p>}
    </section>;
}

export function ArticleHistory({ query }: { query: string }) {
  const { total, items } = searchArticles(getDb(), query);
  return <ArticleHistoryList query={query} total={total} items={items} />;
}
