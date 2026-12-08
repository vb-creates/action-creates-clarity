import { createHash } from "node:crypto";
import { discoverySignals, type DiscoveryFeeds } from "./article-discovery";
import { activeEducation, createArticleProject, saveArticleNotes, setArticleEducation, setArticleTopic } from "./article-store";
import { listJournal } from "./content";
import { hasCredentialMaterial } from "./credential-screen";
import type { DB } from "./db";
import { dayOffset, istDate, shiftDay } from "./ist";
import { knowledgeIndex } from "./notion-tree";
import { personalWinners } from "./personal-posts";
import { all, get, getSetting, setSetting, str } from "./sql";
import { studyExamples, UNANALYSED_STUDY } from "./study";
import { usableCreatorText } from "./study-v3";
import { normalizePreferences } from "./write-controls";
import { studyPassages } from "./study-master-retrieval";
import { contextualPassage, studySimilarity, studyTerms } from "./study-outline";
import { combinedCandidates } from "./study-writer";

type Kind = "journal" | "idea" | "knowledge" | "conversation" | "progress" | "winner" | "audience" | "project" | "trend" | "creator";
type Source = { id: string; kind: Kind; label: string; href: string; body: string; at: string };
type Lead = Source & { priority: number; reason: string; articleId?: number; educationId?: number };
type Evidence = Omit<Source, "body"> & { excerpt: string; shortened: boolean };
export type Direction = {
  id: string; subject: string; question: string; reason: string; format: string; source: Evidence;
  reading?: Evidence; craft?: Evidence; articleId?: number; educationId?: number;
};
type Seen = { id: string; terms: string[]; kind: Kind };
type History = Record<string, Seen[]>;
const historyKey = "daily_content_directions";
const archive = /\b(?:archived|deprecated|superseded)\b/iu;
const operations = /(?:^| \/ )(?:runbooks?|internal checklists?|transport logs?)(?:$| \/ )/iu;
const conversation = /\b(?:transcripts?|conversations?|x spaces?|discussions?|interviews?)\b/iu;
const development = /\b(?:build log|development notes|progress log|release notes|changelog|project notes|retrospective)\b/iu;
const hash = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 24);
const signature = (text: string) => [...studyTerms(text)].slice(0, 80).map(hash);

function sourceUrl(value: string) {
  if (value.startsWith("/content?") || value === "/today") return value;
  if (!URL.canParse(value)) return "";
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port ? url.href : "";
}

function historical(date: string, now: Date) {
  return Boolean(date) && Number.isFinite(Date.parse(date)) && now.getTime() >= Date.parse(date);
}

function safe(source: Source) {
  return Boolean(source.href && source.label && studyTerms(source.body).size >= 4 && !hasCredentialMaterial(source));
}

function show(source: Source, query = new Set<string>(), body = source.body): Evidence {
  const passage = contextualPassage(body, query, 440);
  return { id: source.id, kind: source.kind, label: source.label, href: source.href,
    at: source.at, excerpt: passage.text, shortened: passage.text !== source.body.trim() };
}

function subject(excerpt: string) {
  const text = excerpt.replace(/^(?:\[\d{2,3}:\d\d:\d\d\]\s*)+/mu, "").replace(/\s+/gu, " ").trim();
  if (text.length <= 125) return text;
  const first = Array.from(new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text))[0]?.segment.trim() || "";
  return first.length >= 35 && first.length <= 125 ? first : text.slice(0, 125).replace(/\s+\S*$/u, "") + "…";
}

const format = (kind: Kind) => kind === "winner" || kind === "audience" ? "X post" :
  kind === "project" || kind === "conversation" ? "Article investigation" : "Journal exploration";

function inquiry(lead: Lead, excerpt: string, reading?: Evidence) {
  if (lead.kind === "project") return "What would a reader need to understand or try before they could make progress on this project gap?";
  const question = excerpt.match(/(?:^|[.!]\s+)([^.!?\n]{15,180}\?)/u)?.[1]?.trim();
  if (question && !["trend", "creator"].includes(lead.kind)) return question;
  switch (lead.kind) {
    case "winner": return "Where does the argument in this post stop being useful? Test it against a case you left out.";
    case "audience": return "What would answer this reader’s concern that your original post left open?";
    case "conversation": return "What tension in this exchange would change how you think or act if you resolved it?";
    case "progress": return "What can you learn from this work, and what would you test next?";
    case "journal": return "What did you notice here that your earlier assumptions would have led you to miss?";
    case "idea": return "What would make this idea useful to someone who has already heard the obvious advice?";
    case "trend": return "What does this example leave unexplained, and what can you verify from your own reading or work?";
    default: return reading ? "Where do these two sources agree in principle but differ in practice?" :
      "What does this passage explain that the usual account leaves out?";
  }
}

function priorDays(db: DB): History {
  try { return JSON.parse(getSetting(db, historyKey) || "{}") as History; }
  catch { return {}; }
}

const cache = new WeakMap<DB, { day: string; revision: string; items: Direction[] }>();

export function dailyDirections(db: DB, now = new Date(), options: {
  feeds?: DiscoveryFeeds; preview?: boolean; history?: History;
} = {}): Direction[] {
  const today = istDate(now);
  const past = options.history ?? priorDays(db);
  const recent = Object.entries(past).filter(([day]) => day >= shiftDay(today, -6) && day < today).flatMap(([, values]) => values);
  const priorIds = new Set(recent.map(item => item.id));
  const priorTerms = recent.map(item => new Set(item.terms));
  const fresh = (at: string) => historical(at, now) ? Math.max(0, 14 - dayOffset(istDate(new Date(at)), today)) : 0;
  const { graph } = knowledgeIndex(db);
  const journal = new Map(listJournal(db).map(row => ["journal:" + row.id, row]));
  const ideas = new Map(all(db, "SELECT id, created_at FROM content_ideas").map(row => ["idea:" + row.id, str(row.created_at)]));
  const publications = new Map(all(db, "SELECT id, created_at FROM content_posts WHERE example=0 AND removed=0")
    .map(row => ["post:" + row.id, str(row.created_at)]));
  const knowledge = combinedCandidates(db, normalizePreferences({}), true).flatMap((row): Source[] => {
    if (row.craft || !row.body.trim() || archive.test(row.label || "") || hasCredentialMaterial(row)) return [];
    const id = row.id.split(":")[1];
    if (row.id.startsWith("notion:")) {
      const node = graph[id];
      if (!node?.edited || !historical(node.edited, now) || operations.test(row.label?.replace(/^Notion · /u, "") || "")) return [];
      const kind = conversation.test(node.title) ? "conversation" : development.test(node.title) ? "progress" : "knowledge";
      return [{ ...row, label: node.title || row.label || "Notion", kind,
        href: sourceUrl(row.url || ""), at: node.edited }];
    }
    const entry = journal.get(row.id);
    if (entry) return historical(entry.updatedAt, now) ? [{ ...row, label: "Journal · " + entry.day, kind: "journal",
      href: "/content?tab=journal&entry=" + entry.id + "#journal-editor", at: entry.updatedAt }] : [];
    if (ideas.has(row.id)) return historical(ideas.get(row.id)!, now) ? [{ ...row, label: row.label || "Idea Bank",
      kind: "idea", href: "/content?tab=journal#idea-" + id, at: ideas.get(row.id)! }] : [];
    if (publications.has(row.id) && historical(publications.get(row.id)!, now) && /^\d+$/u.test(id)) return [
      { ...row, label: "Your published post", kind: "winner", href: "/content?tab=study&lens=mine&window=all&post=" + id + "#winner-post",
        at: publications.get(row.id)! },
    ];
    return [];
  }).filter(safe);
  const leads: Lead[] = [];
  const add = (source: Source, priority: number, reason: string, links: {articleId?: number; educationId?: number} = {}) => {
    if (!safe(source)) return;
    leads.push({ ...source, priority: priority + fresh(source.at), reason, ...links });
  };
  for (const source of knowledge) {
    if (source.kind === "journal") add(source, 23, "Your Journal gives you a firsthand starting point.");
    if (source.kind === "idea") add(source, 23, "You saved this in your Idea Bank for further work.");
    if (source.kind === "conversation" && fresh(source.at)) add(source, 25, "A recently updated discussion contains a question or tension worth following.");
    if (source.kind === "progress" && fresh(source.at)) add(source, 24, "A recently updated development note gives you a concrete piece of work to reflect on.");
    if (source.kind === "knowledge") add(source, fresh(source.at) ? 19 : 9, fresh(source.at) ?
      "This recently updated Notion source gives you material for a fresh inquiry." : "This earlier reading may be worth revisiting with what you know now.");
  }
  for (const log of all(db, "SELECT day, learned, decisions, wins, updated_at FROM daily_logs ORDER BY day DESC LIMIT 30")) {
    const at = str(log.updated_at);
    if (!historical(at, now) || !fresh(at)) continue;
    const source: Source = { id: "checkin:" + log.day, kind: "progress", at,
      label: "Your check-in · " + log.day, href: "/today", body: [log.learned, log.decisions, log.wins].map(str).filter(Boolean).join("\n\n") };
    if (safe(source)) knowledge.push(source);
    add(source, 25, "Your own check-in records a result, lesson or decision you can examine.");
  }
  for (const row of all(db, `SELECT t.id,t.project_id,t.text,t.created_at,p.topic FROM article_turns t JOIN article_projects p ON p.id=t.project_id
    WHERE t.source_type='founder_answer' ORDER BY t.created_at DESC,t.id DESC LIMIT 40`)) {
    const at = str(row.created_at);
    if (!historical(at, now)) continue;
    const articleId = Number(row.project_id);
    const source: Source = { id: "answer:" + row.id, kind: "conversation", at, label: str(row.topic) || "Your article interview",
      href: "/content?tab=journal&article=" + articleId, body: str(row.text) };
    if (safe(source)) knowledge.push(source);
    if (fresh(at)) add(source, 21, "You already started developing this thought in an article interview.", { articleId });
  }
  const project = activeEducation(db);
  if (project && historical(project.updatedAt, now)) {
    const gaps = project.gaps.split(/\n+/u).map(text => text.replace(/^\s*[-*•]\s*/u, "").trim()).filter(Boolean);
    for (const gap of gaps.slice(0, 12)) add({ id: "gap:" + project.id + ":" + hash(gap), kind: "project", at: project.updatedAt,
      href: "/content?tab=journal&education=" + project.id, label: project.title, body: gap }, 21,
    "This is a recorded gap in the active educational project. Use it when it advances the reader’s transformation.", { educationId: project.id });
  }
  // My winners supplies editorial marks and age-matched performance separately.
  const board = personalWinners(db, "all", now);
  const byId = new Map(knowledge.map(source => [source.id, source]));
  for (const card of [...board.due, ...board.ranked, ...board.marked]) {
    const source = byId.get("post:" + card.id);
    if (!source || leads.some(lead => lead.id === source.id)) continue;
    const measured = historical(card.measuredAt, now) && card.ratio !== null && card.ratio > 1;
    if (!card.due && !card.worthwhile && !measured) continue;
    const theme = measured ? board.learning.ideas.find(group => group.examples.includes(card.id)) : undefined;
    const structure = measured ? board.learning.structures.find(group => group.examples.includes(card.id)) : undefined;
    add(source, card.due ? 30 : card.worthwhile ? 24 : theme ? 21 : 18, card.due ? "You set this post aside to revisit." :
      card.worthwhile ? "You marked this published idea as worth developing." :
      theme ? "This idea recurs in posts that beat your usual reach at a similar age. Try an angle the earlier posts left out." :
      structure ? "This belongs to a writing structure that repeatedly reached more people than usual. Test whether a new angle gives it substance." :
      "This post reached more readers than usual at its recorded measurement. That’s a reason to revisit it, separate from editorial quality.");
  }
  const discovery = discoverySignals(db, "broad", now, options.feeds);
  for (const row of discovery.audience_replies) {
    if (!historical(row.published_at, now) || dayOffset(istDate(new Date(row.published_at)), today) > 21) continue;
    const source: Source = { ...row, kind: "audience", at: row.published_at, href: sourceUrl(row.url), body: row.text };
    add(source, row.current ? 29 : 17, row.current ? "A recent public reply gives you a reader’s actual question or reaction." :
      "This is a past reader reaction. It may still be worth answering, but it doesn’t establish current demand.");
  }
  for (const row of discovery.trends.filter(row => row.current)) add({
    ...row, kind: "trend", at: row.published_at, href: sourceUrl(row.url), body: row.text,
  }, 15, "This example is in ACC’s recent trend research. A single post can suggest a question, but cannot establish demand.");
  const creators = studyExamples(db).flatMap(row => {
    if (!historical(row.posted, now) || !row.how || row.how === UNANALYSED_STUDY) return [];
    const body = usableCreatorText(db, row.link);
    const id = row.link.split("/").at(-1) || "";
    if (!/^\d+$/u.test(id) || !body) return [];
    const source: Source = { id: "creator:" + id, label: row.name + " · " + row.format, kind: "creator",
      href: "/content?tab=study#creator-post-" + id, at: row.posted, body };
    return safe(source) && !hasCredentialMaterial(row.how) ? [{ source, how: row.how, format: row.format }] : [];
  });
  const postedTopics = all(db, "SELECT topic FROM article_projects WHERE status='posted' AND datetime(updated_at)<=datetime(?)", [now.toISOString()]);
  const revision = hash(JSON.stringify([leads, knowledge, creators, recent, postedTopics]));
  const cached = cache.get(db);
  if (!options.preview && cached?.day === today && cached.revision === revision) return cached.items;

  const passages = knowledge.flatMap(source => studyPassages({ id: source.id, body: source.body }).flatMap(row => {
    const words = studyTerms(row.text + " " + row.section);
    return words.size >= 5 ? [{ source, row, words }] : [];
  }));
  const counts = new Map<string, number>();
  for (const passage of passages) for (const word of passage.words) counts.set(word, (counts.get(word) || 0) + 1);
  const weight = (word: string) => Math.log1p(passages.length / (1 + (counts.get(word) || 0)));
  const explored = [
    ...knowledge.filter(row => row.kind === "winner").map(row => studyTerms(row.body)),
    ...postedTopics.map(row => studyTerms(str(row.topic))),
  ].filter(words => words.size >= 5);
  const used = new Set<string>();
  const output: Direction[] = [];
  const chosen: Set<string>[] = [];
  const recentKinds = new Map<Kind, number>();
  for (const day of [-1, -2]) {
    for (const item of (past[shiftDay(today, day)] || []).slice(0, 3)) {
      recentKinds.set(item.kind, (recentKinds.get(item.kind) || 0) + (day === -1 ? 4 : 2));
    }
  }
  const priority = (lead: Lead) => lead.priority - (recentKinds.get(lead.kind) || 0);
  const sorted = leads.sort((a, b) => priority(b) - priority(a) || Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id));
  const candidates = sorted.filter(lead => !priorIds.has(hash(lead.id)));
  for (const lead of candidates) {
    if (output.length === 3) break;
    if (used.has(lead.kind) || output.some(item => item.reading?.id === lead.id)) continue;
    // Each seed starts with an actual passage. Search full documents to find a
    // second source, but only offer it where there is specific shared evidence.
    const windows = studyPassages({ id: lead.id, body: lead.body }).filter(row => studyTerms(row.text).size >= 5);
    const anchors = windows.length <= 6 ? windows : Array.from({ length: 6 }, (_, i) => windows[Math.round(i * (windows.length - 1) / 5)]);
    const best = anchors.flatMap(row => {
      const query = studyTerms(row.text);
      if (chosen.some(words => studySimilarity(words, query) >= 0.33) ||
        (lead.kind !== "winner" && explored.some(words => studySimilarity(words, query) > 0.68))) return [];
      const terms = new Set([...query].slice(0, 80).map(hash));
      if (priorTerms.some(words => studySimilarity(words, terms) >= 0.42)) return [];
      let match: typeof passages[number] | undefined;
      let bestScore = 0;
      const core = [...query].filter(word => (counts.get(word) ?? 0) <= Math.max(8, passages.length / 10));
      for (const passage of passages) {
        if (passage.source.id === lead.id || passage.source.kind === lead.kind ||
          output.some(item => item.source.id === passage.source.id || item.reading?.id === passage.source.id) ||
          studySimilarity(query, passage.words) > 0.62) continue;
        const shared = core.filter(word => passage.words.has(word));
        if (shared.length < 3) continue;
        const score = shared.reduce((sum, word) => sum + weight(word), 0) / Math.sqrt(Math.max(10, passage.words.size));
        if (score > bestScore) { match = passage; bestScore = score; }
      }
      return [{ row, query, match, score: bestScore }];
    }).sort((a, b) => b.score - a.score)[0];
    if (!best || ((lead.kind === "trend" || lead.kind === "winner") && !best.match && lead.priority < 30)) continue;
    const source = show(lead, best.query, best.row.text);
    const reading = best.match ? show(best.match.source, best.query, best.match.row.text) : undefined;
    const suggestedFormat = format(lead.kind);
    const suitable = suggestedFormat === "X post" ? ["Short post", "Long post"] :
      suggestedFormat === "Article investigation" ? ["Article", "Thread"] : [];
    const craftExample = creators.filter(creator => suitable.includes(creator.format) &&
      !output.some(item => item.craft?.id === creator.source.id))
      .sort((a, b) => {
        const score = (item: typeof a) => studySimilarity(best.query, studyTerms(item.source.body));
        return score(b) - score(a) || Date.parse(b.source.at) - Date.parse(a.source.at);
      })[0];
    const craft = craftExample ? show({ ...craftExample.source, body: craftExample.how }) : undefined;
    chosen.push(best.query);
    used.add(lead.kind);
    output.push({ id: hash(lead.id), subject: subject(source.excerpt), question: inquiry(lead, source.excerpt, reading), format: suggestedFormat,
      reason: lead.reason, source, reading, craft, articleId: lead.articleId, educationId: lead.educationId });
  }

  if (!options.preview) cache.set(db, { day: today, revision, items: output });
  return output;
}

export function rememberDirections(db: DB, day: string, items: Direction[]) {
  const earlier = priorDays(db)[day];
  if (items.every(item => earlier?.some(seen => seen.id === item.id))) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    const history = priorDays(db);
    const seen = new Map((history[day] || []).map(item => [item.id, item]));
    for (const item of items) seen.set(item.id, { id: item.id, terms: signature(item.source.excerpt), kind: item.source.kind });
    history[day] = [...seen.values()].slice(-18);
    setSetting(db, historyKey, JSON.stringify(Object.fromEntries(Object.entries(history).filter(([date]) => date >= shiftDay(day, -6)))));
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function prepareDirectionArticle(db: DB, item: Direction, now = new Date()): number {
  if (item.articleId && get(db, "SELECT id FROM article_projects WHERE id=?", [item.articleId])) return item.articleId;
  const key = "daily_direction_article:" + item.id;
  db.exec("BEGIN IMMEDIATE");
  try {
    const prior = Number(getSetting(db, key));
    const existing = prior && get(db, "SELECT id FROM article_projects WHERE id=?", [prior]);
    if (existing) { db.exec("COMMIT"); return prior; }
    const id = createArticleProject(db, now);
    setArticleTopic(db, id, item.subject, item.question);
    const notes = [item.source, item.reading, item.craft].flatMap((row, index) => row ?
      [(index === 2 ? "Craft reference · " : "") + row.label + "\n" + row.href + "\n" + row.excerpt] : []).join("\n\n");
    saveArticleNotes(db, id, notes, "");
    if (item.educationId) setArticleEducation(db, id, item.educationId);
    if (item.source.kind === "winner") db.prepare("UPDATE article_projects SET source_post_id=? WHERE id=?").run(item.source.id.slice(5), id);
    db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(id));
    db.exec("COMMIT");
    return id;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
