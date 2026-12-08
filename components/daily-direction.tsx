import Link from "next/link";
import { developDirectionAction } from "@/app/content/direction-actions";
import type { Direction } from "@/lib/daily-direction";

function Source({ evidence, label, showExcerpt = true }: { evidence: Direction["source"]; label: string; showExcerpt?: boolean }) {
  const external = evidence.href.startsWith("https:");
  return <div>
    <p className="hint">{label} · {external ?
      <a href={evidence.href} target="_blank" rel="noopener noreferrer">{evidence.label}</a> :
      <Link href={evidence.href}>{evidence.label}</Link>}</p>
    {showExcerpt && <blockquote>{evidence.excerpt}{evidence.shortened ? " […]" : ""}</blockquote>}
  </div>;
}

export function DailyDirection({ items, selected }: { items: Direction[]; selected?: string }) {
  const active = items.find(item => item.id === selected);
  const [first, ...others] = active ? [active, ...items.filter(item => item !== active)] : items;
  const card = (item: Direction, heading: "h3" | "p") => {
    const Title = heading;
    return <div className="stack direction-item">
      <Title>{item.subject}</Title>
      <p>{item.question}</p>
      <p className="hint">{item.reason}</p>
      <Source evidence={item.source} label="Starting point" showExcerpt={item.subject !== item.source.excerpt || item.source.shortened} />
      {item.reading && <Source evidence={item.reading} label="Read alongside it" />}
      {item.craft && <details><summary>Creator example for craft</summary><Source evidence={item.craft} label="Study reference" /></details>}
      <div className="row direction-actions">
        <span className="tag">{item.format}</span>
        <Link className="btn" href={item.source.kind === "journal" ? item.source.href :
          "/content?tab=journal&direction=" + item.id + "#journal-editor"}>Explore in Journal</Link>
        {item.source.kind === "winner" ?
          <Link className="btn" href={item.source.href}>Open in My winners</Link> :
          <form action={developDirectionAction}>
            <input type="hidden" name="direction" value={item.id} />
            <button className="btn" type="submit">{item.articleId ? "Resume article" : "Develop as article"}</button>
          </form>}
      </div>
    </div>;
  };
  return <section className="card stack daily-direction" id="daily-direction" aria-labelledby="direction-title">
    <h2 id="direction-title">Today’s direction</h2>
    {first ? <>
      {card(first, "h3")}
      {others.length > 0 && <details>
        <summary>{others.length === 1 ? "One more direction" : "Two more directions"}</summary>
        {others.map(item => <div className="direction-alternative" key={item.id}>{card(item, "h3")}</div>)}
      </details>}
    </> : <p className="hint">No fresh direction from your saved sources yet.</p>}
  </section>;
}
