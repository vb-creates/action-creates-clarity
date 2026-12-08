import type { DB } from "@/lib/db";
import { get } from "@/lib/sql";
import type { StudyExample } from "@/lib/study";
import { verifiedPost } from "@/lib/study-v3";
import type { Details } from "@/lib/study-v3-result";

type Source = {
  text?: string; excerpt?: string; hook?: string; hypothesis?: string;
  analysis?: { steps: string[]; pacing?: string; presentation?: string; teaching?: string };
  thread_posts?: { link: string; text: string }[]; thread_complete?: boolean;
  article_cover_url?: string; article_title?: string; article_body?: string; article_complete?: boolean; transcript?: string;
};

export function StudyPatternPanel({db,example,moves,collapseMoves=false}:{db:DB;example:StudyExample;moves?:Details["moves"];collapseMoves?:boolean}) {
  const row = get(db,"SELECT raw FROM study_sources WHERE link=?", [example.link]);
  const source: Source = row ? JSON.parse(String(row.raw)) : {};
  const fullText = verifiedPost(db,example.link);
  const text = fullText || source.text || source.excerpt || example.text;
  const analysis = source.analysis;
  const MovesPanel=collapseMoves ? "details" : "section";
  const MovesHeading=collapseMoves ? "summary" : "h3";
  return <aside className="card stack" aria-label="Selected creator post and pattern">
    <h2>The pattern</h2>
    <p>{example.name}{example.posted && " · "+example.posted} · <a href={example.link} target="_blank" rel="noopener noreferrer">@{example.handle} · Open original on X</a></p>
    <h3>Original post · {example.format}</h3>
    {!fullText && <p className="hint">{text ? "Available text only. Full post text is unverified." : "Post text unavailable."}</p>}
    {text && <p className="post-copy">{text}</p>}
    {example.images.map((image,i)=><a key={i} href={image.url || image.preview} target="_blank" rel="noopener noreferrer">
      <img className="shot" src={image.preview || image.url} alt={image.url===source.article_cover_url ? "Article cover" : image.type==="video" ? "Creator video preview" : "Creator post image"}/>
    </a>)}
    {source.thread_posts?.length ? <section><h3>{source.thread_complete ? "Full thread" : "Available thread posts"}</h3>
      {source.thread_posts.filter(post=>post.link!==example.link).map(post=><p className="post-copy" key={post.link}>{post.text}</p>)}</section> : null}
    {source.article_title && <p><strong>{source.article_title}</strong></p>}
    {source.article_body && <section><h3>{source.article_complete ? "Full article" : "Article excerpt"}</h3><p className="post-copy">{source.article_body}</p></section>}
    {source.transcript && <section><h3>Available transcript</h3><p className="post-copy">{source.transcript}</p></section>}
    {!row && example.evidence && example.evidence!==text && <section><h3>Additional saved material</h3><p className="post-copy">{example.evidence}</p></section>}
    {example.limitation && <p className="hint">{example.limitation}{fullText && !source.transcript && " Written copy is available for text-only study."}</p>}
    <h3>Structural breakdown</h3>
    {source.hook && <p><strong>Hook</strong> · {source.hook}</p>}
    {analysis?.steps?.length ? <ol>{analysis.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>
      : !moves?.length && <p className="hint">No example-specific steps have been received for this post.</p>}
    {analysis?.pacing && <p><strong>Pacing</strong> · {analysis.pacing}</p>}
    {analysis?.presentation && <p><strong>Presentation</strong> · {analysis.presentation}</p>}
    {analysis?.teaching && <p><strong>Teaching technique</strong> · {analysis.teaching}</p>}
    {source.hypothesis && <p>{source.hypothesis}</p>}
    {moves?.length ? <MovesPanel><MovesHeading>Writer’s analysis of the creator’s moves</MovesHeading>
      <ol>{moves.map((move,i)=><li key={i}><strong>{move.job}</strong> · {move.device}<p className="post-copy">{move.creator_line}</p></li>)}</ol></MovesPanel> : null}
  </aside>;
}
