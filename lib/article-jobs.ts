import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import type { DB } from "./db";
import { compassOf } from "./content";
import { getDirection } from "./onboarding";
import { ensurePersonalPosts, resonantForBrief, rewriteRepeats, saveRewrite, setPostNote, sourcePostBrief } from "./personal-posts";
import { hasUnlabelledSpeakers, listKnowledge } from "./knowledge";
import { SEED_PAGES } from "./seed";
import { bestPassage, contextualPassage, studyTerms } from "./study-outline";
import { discoveryEvidence, discoverySignals, type DiscoveryFeeds, type TopicMode } from "./article-discovery";
import { knowledgeIndex, sourceRole } from "./notion-tree";
import { confirmedFounderExcerpt, FOUNDER_EXPERIENCE_ROLE } from "./founder-experience";
import { prepareNotionWrite, PRIVATE_WRITE, readNotionDocument } from "./notion-write";
import { notionToken } from "./xguard";
import { writingLearning } from "./writing-learning";
import { pendingSample } from "./write-sample";
import { all, get, getSetting, str } from "./sql";
import {
  ARTICLE_ACK_TIMEOUT_MS,
  ARTICLE_RESPONSE_TIMEOUT_MS,
  BRAND_PILLARS,
  USAGE_LIMIT_CODE,
  type ArticlePurpose,
} from "./article-status";
import { HARD_BRIEF_BYTES, INTERVIEW_BRIEF_BYTES, LARGE_BRIEF_BYTES, LIMITS, RESULT_BYTES, parseArticleDelivery, type Passage } from "./article-contract";
import { buildMethodReference, craftAllowlist, excludedFromKnowledge, masterStrategyFrom, strategyContextText, weightedScore, MASTER_STRATEGY_PATH } from "./article-reading";
import {
  addArticleQuestions,
  activeEducation,
  addArticleVersion,
  articleKnowledge,
  articleRequest,
  claimArticleRequest,
  decisionsOf,
  educationArticles,
  listEducation,
  markArticleDeveloping,
  mergeArticleKnowledge,
  projectTopic,
  rememberKnowledge,
  saveEducationSynthesis,
  setEducationNote,
  setWriterNote,
  storeSupport,
  storeSynthesis,
  storedSynthesis,
  turnsOf,
  updateArticleRequest,
  versionsOf,
  type StoredRequest,
} from "./article-store";

const GUIDANCE = "Use the founder's answers as his words. AI questions, summaries, proposed arguments and drafts are not his beliefs. Do not promote ACC unless his answers do. The pillars are building yourself, your audience and your business; use one only when his material supports it. Do not repeat an argument he has already published. Do not ask a question he has already answered.";
const INTERVIEW_BATCH = " Analyse all previous answers in this session. Generate five new questions that deepen the thinking. Do not repeat a question already asked.";
const EDUCATION_QUESTION = "This topic contributes to the educational project in this brief. Where it serves the topic, ask about a framework, an exercise, an example, a method, a mistake, a mechanism, a gap or an original view. Do not force the project into the question.";
const EDUCATION_TOPIC = "The founder requested topics for the active project. Use its desired transformation, reader problem and knowledge gaps, alongside curiosity and other relevant evidence. Find distinct arguments that advance the project. He may ignore every suggestion and write his own topic.";
const TOPIC_GUIDANCE = [
  " Explore the three pillars using cached emerging conversations, creator performance, the founder’s relative reach, public reader questions and disagreements, recurring reader problems, authorized knowledge, documented experience, weak explanations, prior ideas worth deepening, interests and the Idea Bank, possible product needs and project gaps.",
  "These are signals, with no quotas. Choose genuine intellectual connections and explain what changes in the reader’s understanding. Journal evidence is optional.",
  "In broad mode the project gap is one signal. Neither it nor strategy background sets a default subject.",
  "Take a meaningfully different position from avoid_topics, avoid_arguments, explored_arguments and published. A new title alone is insufficient.",
  "Describe reach and reach_ratio as impressions, not subscribers. Separate audience observations, trend snapshots and intellectual potential. Treat market demand as unverified unless directly supported.",
  "Cite supplied evidence IDs only. Return a title, central idea, why now, reader change and unique perspective, with the discovery basis and evidence IDs where available.",
].join(" ");
const SOURCE_NOTE = " source_post is a post he already published and this job develops that idea. Do not paraphrase it. Its reach is impressions, not subscribers.";
const REWRITE_GUIDANCE = "Write one new standalone post from the same underlying idea as source_post. Do not paraphrase, quote or lightly edit the original. Change the argument, the example, the perspective or the structure, and name that change in angle. Do not repeat an argument in explored_arguments. Reach numbers are impressions, not subscribers. Do not claim subscriber results. Return one post. Do not publish.";
const READER_TRANSFORMATION = "State what the reader will understand or do differently as before-belief -> after-understanding -> action. The article has to make that change. A categorised summary of the interview is not the article.";
const FOR_VB_ONLY = "gaps and unresolved_questions are for VB only. They are not draft material. Do not write them into the article.";
const DEVELOPMENT_INSTRUCTIONS = {
  advance_prior: "Advance at least one prior central argument, or explain why this piece is new. Refer to earlier pieces by id only.",
  contradiction: "Name the contradiction or objection, and the mechanism.",
  reader_transformation: "before-belief -> after-understanding -> action",
};
export const BRIEF_HARD_STOP = "The brief is over the 180,000 byte hard stop. Protected sections were kept, so nothing was sent.";
const MIN_PRIOR_ARGUMENTS = 3;

type Env = Partial<NodeJS.ProcessEnv>;
type Ranked = Passage & { score: number; area: string; branch: string; newest: string };

function termsOf(value: string) {
  return [...new Set(value.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 3))];
}

function score(text: string, needles: string[]) {
  return weightedScore(text, needles);
}

function excerpt(text: string, needles: string[], max: number) {
  if (text.length <= max) return text;
  const lower = text.toLowerCase();
  const at = needles.map((term) => lower.indexOf(term)).filter((index) => index >= 0).sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, at - 80);
  let end = start + max;
  const url = /https:\/\/[^\s<>"']+/.exec(text.slice(start));
  if (url && url.index < max) end = Math.max(end, start + url.index + url[0].length);
  return text.slice(start, end);
}

function clip(value: string, max: number) {
  const text = value.trim();
  return text.length <= max ? text : text.slice(0, max);
}

export function articlePassages(db: DB, projectId: number, query: string, limit: number, excerptMax: number, discovery = false, prefer: string[] = [], breadth = false): Passage[] {
  const topicTerms = discovery || breadth ? studyTerms(query) : null;
  const needles = topicTerms ? [...topicTerms] : termsOf(query);
  const preferred = new Set(prefer.map((id) => id.toLowerCase()));
  const wants = (id: string) => preferred.has(id.toLowerCase());
  if (!breadth && !needles.length && !preferred.size) return [];
  const ranked: Ranked[] = [];
  const add = (passage: Passage & { score: number }, area = passage.role, branch = area, newest = "") => {
    if (passage.text.trim()) ranked.push({ ...passage, area, branch, newest });
  };
  const index = knowledgeIndex(db);
  for (const page of listKnowledge(db)) {
    if (!page.body.trim()) continue;
    const notionId = page.notionId.toLowerCase();
    const notionPage = /^[0-9a-f-]{36}$/i.test(notionId);
    if (discovery && notionPage && (!page.syncedAt || !index.eligible(notionId) ||
        SEED_PAGES.some(seed => seed.notionId === notionId && seed.body === page.body))) continue;
    const node = index.graph[notionId];
    const storedRole = node?.role || (page.kind === "voice" ? "writing guidance" : discovery ? sourceRole(notionId) : "external knowledge");
    const unlabelled=hasUnlabelledSpeakers(page.body);
    const role=unlabelled && storedRole===FOUNDER_EXPERIENCE_ROLE ? "external knowledge" : storedRole;
    if (excludedFromKnowledge(page, role)) continue;
    const passage = topicTerms ? breadth ? contextualPassage(page.body, topicTerms) : bestPassage(page.body, topicTerms) : null;
    const points = (passage?.score ?? score(page.body, needles)) + score(page.title, needles) * 2;
    const id = notionPage ? `notion:${page.notionId}` : `note:${page.id}`;
    if (!breadth && !points && !wants(id)) continue;
    const text = passage?.text ?? excerpt(page.body, needles, excerptMax);
    const founder = !discovery && notionPage && role === "external knowledge" && index.eligible(notionId) ?
      confirmedFounderExcerpt(db,notionId,page.body) : undefined;
    const coverage=(value:string)=>{
      const lower=value.toLowerCase();
      return needles.filter(term=>lower.includes(term)).length;
    };
    const founderCoverage = founder ? coverage(founder) : 0;
    const useFounder = founder && founder.length<=excerptMax && founderCoverage>0 && founderCoverage>=coverage(text);
    const root = node?.root || notionId;
    let branch = notionId;
    if (breadth) for (let parent = node?.parent; parent && parent !== root && index.graph[parent]; parent = index.graph[parent].parent) branch = parent;
    add({
      id, label: page.title+(unlabelled ? " (unverified transcript, speaker labels unavailable)" : ""), role: useFounder ? FOUNDER_EXPERIENCE_ROLE : role, url: page.url,
      text: useFounder ? founder : text, score: points + (wants(id) ? 1_000 : 0) + (discovery ? 0 : 1),
    }, "notion:" + root, branch, node?.edited || page.syncedAt);
  }
  for (const idea of all(db, "SELECT id, text, know, reader_problem, next_action, created_at FROM content_ideas ORDER BY id DESC LIMIT ?", [breadth ? -1 : 40])) {
    const id = `idea:${idea.id}`;
    const body = breadth ? [idea.text, idea.know, idea.reader_problem, idea.next_action].map(str).filter(Boolean).join("\n") : str(idea.text);
    const points = score(body, needles);
    if (breadth || points || wants(id)) add({ id, label: "Idea Bank", role: "idea", url: "",
      text: breadth ? contextualPassage(body, topicTerms!).text : clip(body, excerptMax), score: points + (wants(id) ? 1_000 : 0) }, "ideas", "ideas", str(idea.created_at));
  }
  for (const entry of all(db, "SELECT id, day, body FROM content_journal ORDER BY updated_at DESC LIMIT ?", [discovery ? -1 : 40])) {
    const id = `journal:${entry.id}`;
    const passage = topicTerms ? breadth ? contextualPassage(str(entry.body), topicTerms) : bestPassage(str(entry.body), topicTerms) : null;
    const points = passage?.score ?? score(str(entry.body), needles);
    if (breadth || points || wants(id)) add({ id, label: `Journal ${entry.day}`, role: "journal", url: "", text: passage?.text ?? excerpt(str(entry.body), needles, excerptMax), score: points + (wants(id) ? 1_000 : 0) }, "journal", "journal", str(entry.day));
  }
  for (const answer of all(db, `SELECT t.id, t.project_id, t.text, t.updated_at FROM article_turns t
      WHERE t.source_type='founder_answer' AND t.project_id!=? AND length(trim(t.text))>0`, [projectId])) {
    const id = `answer:${answer.project_id}:${answer.id}`;
    const points = score(str(answer.text), needles);
    if (breadth || points || wants(id)) add({ id, label: "Earlier founder answer", role: "founder answer", url: "",
      text: breadth ? contextualPassage(str(answer.text), topicTerms!).text : str(answer.text), score: points + (wants(id) ? 1_000 : breadth ? 0 : 2) }, "interviews", str(answer.project_id), str(answer.updated_at));
  }
  for (const argument of all(db, "SELECT id, project_id, body FROM article_versions WHERE source_type='founder_approved_argument' AND project_id!=?", [projectId])) {
    const id = `argument:${argument.project_id}:${argument.id}`;
    const points = score(str(argument.body), needles);
    if (breadth || points || wants(id)) add({ id, label: "Founder-approved argument", role: "founder answer", url: "",
      text: breadth ? contextualPassage(str(argument.body), topicTerms!).text : clip(str(argument.body), excerptMax), score: points + (wants(id) ? 1_000 : breadth ? 0 : 2) }, "interviews", str(argument.project_id));
  }
  for (const turn of turnsOf(db, projectId)) {
    if (turn.sourceType !== "founder_answer" || !turn.text.trim()) continue;
    const id = `answer:${projectId}:${turn.id}`;
    if (!wants(id) || ranked.some((item) => item.id.toLowerCase() === id.toLowerCase())) continue;
    add({ id, label: "Founder answer", role: "founder answer", url: "", text: turn.text, score: 1_000 });
  }
  const ordered = breadth ? rotateDiscoveryKnowledge(db, ranked, limit) : ranked.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const seen = new Set<string>();
  return ordered.filter((item) => seen.has(item.id) ? false : (seen.add(item.id), true)).slice(0, limit).map(({ id, label, role, url, text }) => ({ id, label, role, url, text }));
}

function rotateDiscoveryKnowledge(db: DB, ranked: Ranked[], limit: number) {
  const recent = new Set(all(db, `SELECT brief_json FROM article_requests
    WHERE purpose='topic_suggestions' AND brief_json<>'' ORDER BY id DESC LIMIT 4`).flatMap(row => {
    try {
      const knowledge = JSON.parse(str(row.brief_json)).knowledge as { id: string }[] | undefined;
      return (knowledge || []).map(passage => passage.id);
    } catch { return []; }
  }));
  ranked.sort((a, b) => b.score - a.score || Number(recent.has(a.id)) - Number(recent.has(b.id)) ||
    b.newest.localeCompare(a.newest) || a.id.localeCompare(b.id));
  const areas = new Map<string, Map<string, Ranked[]>>();
  for (const row of ranked) {
    const area = areas.get(row.area) || new Map<string, Ranked[]>();
    const branch = area.get(row.branch) || [];
    branch.push(row);
    area.set(row.branch, branch);
    areas.set(row.area, area);
  }
  const selected: Ranked[] = [];
  const byArea = [...areas.values()].map(area => [...area.values()]);
  const hashes = new Set<string>();
  while (selected.length < limit && byArea.length) {
    for (let i = 0; i < byArea.length && selected.length < limit;) {
      const branches = byArea[i], branch = branches.shift()!;
      const row = branch.shift()!;
      if (branch.length) branches.push(branch);
      if (branches.length) i++;
      else byArea.splice(i, 1);
      const key = row.text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
      if (hashes.has(key)) continue;
      hashes.add(key);
      selected.push(row);
    }
  }
  return selected;
}

function publishedAvoid(db: DB, query: string, limit: number) {
  const needles = termsOf(query);
  const posts = all(db, "SELECT id, text, created_at FROM content_posts WHERE example=0 AND removed=0 AND trim(text)!='' ORDER BY created_at DESC LIMIT 40");
  const ranked = posts.map((post, index) => ({
    id: `post:${post.id}`, excerpt: clip(str(post.text), LIMITS.publishedExcerpt),
    score: score(str(post.text), needles) * 10 + (posts.length - index),
  }));
  ranked.sort((a, b) => b.score - a.score);
  return ranked.slice(0, limit).map(({ id, excerpt: text }) => ({ id, excerpt: text }));
}

function sessionOf(db: DB, projectId: number) {
  return turnsOf(db, projectId).map((turn) => ({
    id: turn.id,
    source_type: turn.sourceType,
    text: turn.text,
    ...(turn.sourceType === "founder_answer" ? { cite: `answer:${projectId}:${turn.id}` } : {}),
    ...(turn.sourceType === "ai_question" ? { skipped: turn.skipped } : {}),
  }));
}

function learningBrief(db: DB, query: string, passages: Passage[]) {
  try {
    const allowed = new Set(passages.map((passage) => passage.id));
    return writingLearning(db, { mode: "all", allowed, query, format: "article" }).brief;
  } catch {
    return undefined;
  }
}

function compactLearning(learning: { editorial?: { id: string; signal: string }[]; arguments?: { id: string; state: string }[] }) {
  return {
    v: 1,
    compact: true,
    editorial: (learning.editorial || []).map((item) => ({ id: item.id, signal: item.signal })),
    arguments: (learning.arguments || []).map((item) => ({ id: item.id, state: item.state })),
  };
}

function educationCard(db: DB, id: number) {
  const project = listEducation(db).find((item) => item.id === id);
  if (!project) return null;
  const articles = educationArticles(db, id);
  const explored = articles.map((article) => {
    const knowledge = articleKnowledge(db, article.id);
    const argument = knowledge?.central_argument.source === "founder_approved" ? knowledge.central_argument.text : "";
    return clip([article.topic, argument].filter(Boolean).join(" — "), 160);
  }).filter(Boolean).slice(0, 6);
  const feedback = articles.map((article) => articleKnowledge(db, article.id)?.audience_feedback || "").map((item) => clip(item, 160)).filter(Boolean).slice(0, 4);
  return {
    id: project.id, title: clip(project.title, 160), reader: clip(project.reader, 200), reader_problem: clip(project.readerProblem, 300),
    transformation: clip(project.transformation, 300), asset: clip(project.asset, 120), areas: clip(project.areas, 400), gaps: clip(project.gaps, 500),
    active: project.active, article_count: articles.length, explored, feedback,
  };
}

export function buildProjectBrief(db: DB, educationId: number, requestId: string) {
  const card = educationCard(db, educationId);
  if (!card) return null;
  const articles = educationArticles(db, educationId).map((article) => {
    const knowledge = articleKnowledge(db, article.id);
    const version = versionsOf(db, article.id).find((item) => item.sourceType !== "ai_summary" && item.body.trim());
    return {
      id: article.id, topic: article.topic, status: article.status,
      central_argument: knowledge?.central_argument.text || "",
      central_argument_source: knowledge?.central_argument.source || "",
      reader_problem: knowledge?.reader_problem.text || "",
      full_text: knowledge?.full_text || version?.body || "",
      insights: (knowledge?.key_insights || []).map((item) => ({ text: item.text, source: item.source })),
      experiences: (knowledge?.personal_experiences || []).filter((item) => item.source === "founder_approved").map((item) => item.text),
      feedback: knowledge?.audience_feedback || "",
      publication_status: knowledge?.publication_status || article.status,
      publication_url: knowledge?.publication_url || "",
    };
  }).filter((article) => article.topic || article.full_text);
  if (!articles.length) return null;
  const base = { v: 1, job: "project_synthesis" as const, request_id: requestId, transport: PRIVATE_WRITE, education_id: educationId, education: card, guidance: "Review only these articles. Do not produce a course, file or asset. Readiness is a judgment for him to accept or ignore." };
  let full = articles;
  const document = () => ({ ...base, articles: full });
  while (Buffer.byteLength(JSON.stringify(document())) > LARGE_BRIEF_BYTES && full.some((article) => article.full_text.length > 700)) {
    full = full.map((article) => ({ ...article, full_text: clip(article.full_text, 700) }));
  }
  return Buffer.byteLength(JSON.stringify(document())) > HARD_BRIEF_BYTES ? null : document();
}

function exploredArguments(db: DB): string[] {
  ensurePersonalPosts(db);
  const items: string[] = [];
  const push = (value: string) => {
    const text = clip(value, 160);
    if (!text || items.some((item) => item.toLowerCase() === text.toLowerCase())) return;
    items.push(text);
  };
  for (const row of all(db, "SELECT topic FROM article_projects WHERE trim(topic)!=''")) push(str(row.topic));
  for (const row of all(db, "SELECT knowledge_json FROM article_projects WHERE trim(knowledge_json)!=''")) {
    try {
      const parsed = JSON.parse(str(row.knowledge_json)) as { central_argument?: { text?: string } };
      push(parsed.central_argument?.text || "");
    } catch {
      continue;
    }
  }
  for (const row of all(db, "SELECT angle FROM personal_rewrites WHERE trim(angle)!=''")) push(str(row.angle));
  return items.slice(0, 24);
}

function audienceNotes(db: DB): string[] {
  const items: string[] = [];
  for (const row of all(db, "SELECT audience_feedback FROM article_projects WHERE trim(audience_feedback)!=''")) {
    const text = clip(str(row.audience_feedback), 160);
    if (text && !items.includes(text)) items.push(text);
  }
  return items.slice(0, 8);
}

export function buildRewriteBrief(db: DB, postId: string, requestId: string) {
  const source = sourcePostBrief(db, postId);
  if (!source?.text.trim()) return null;
  const compass = compassOf(db);
  const base = {
    v: 1, job: "post_rewrite" as const, request_id: requestId, transport: PRIVATE_WRITE, project_id: 0,
    pillars: BRAND_PILLARS, guidance: REWRITE_GUIDANCE, count: 1,
    source_post: source,
    compass: { reader: clip(compass.reach, 300), struggle: clip(compass.struggle, 300), voice: clip(compass.mine, 300) },
    explored_arguments: exploredArguments(db),
  };
  let learn: ReturnType<typeof learningBrief> | ReturnType<typeof compactLearning> | undefined = learningBrief(db, source.text, []);
  const document = () => ({ ...base, ...(learn ? { writing_learning: learn } : {}) });
  if (learn && Buffer.byteLength(JSON.stringify(document())) > LARGE_BRIEF_BYTES) learn = compactLearning(learn);
  if (learn && Buffer.byteLength(JSON.stringify(document())) > LARGE_BRIEF_BYTES) learn = undefined;
  const built = document();
  return Buffer.byteLength(JSON.stringify(built)) > HARD_BRIEF_BYTES ? null : built;
}

function priorArticles(db: DB, projectId: number) {
  return all(db, "SELECT id, topic, status, synthesis_json, knowledge_json FROM article_projects WHERE id!=? AND status IN ('approved','posted') ORDER BY updated_at DESC LIMIT 8", [projectId]).flatMap((row) => {
    const id = Number(row.id);
    const knowledge = articleKnowledge(db, id);
    let central = knowledge?.central_argument.text || "";
    if (!central) {
      try { central = String(JSON.parse(str(row.synthesis_json)).central_argument || ""); } catch { central = ""; }
    }
    const topic = str(row.topic);
    if (!topic && !central) return [];
    return [{
      id, topic, central_argument: clip(central, 180),
      publication_status: knowledge?.publication_status || str(row.status),
      publication_url: knowledge?.publication_url || "",
    }];
  });
}

function narrativeContinuity(db: DB, projectId: number) {
  const prior_articles = priorArticles(db, projectId);
  const explored_arguments = exploredArguments(db).slice(0, 12);
  if (!prior_articles.length && !explored_arguments.length) return null;
  return { prior_articles, explored_arguments };
}

function synthesisContext(db: DB, projectId: number) {
  const synthesis = storedSynthesis(db, projectId);
  if (!synthesis) return null;
  return {
    central_argument: synthesis.central_argument,
    outline: synthesis.outline,
    emerging_arguments: synthesis.emerging_arguments,
    unresolved_questions: synthesis.unresolved_questions,
    knowledge_used: synthesis.knowledge_used,
    gaps: synthesis.gaps,
    for_vb_only: FOR_VB_ONLY,
  };
}

export function buildArticleBrief(db: DB, projectId: number, purpose: ArticlePurpose, requestId: string, count: number, extra: { refine?: { title: string; note: string }; topicMode?: TopicMode; section?: string; revisionNote?: string } = {}, options: { reserveOnly?: boolean; now?: Date; discoveryFeeds?: DiscoveryFeeds } = {}) {
  const project = projectTopic(db, projectId);
  if (!project) return null;
  const large = purpose !== "interview_questions";
  const active = activeEducation(db);
  const linked = project.educationId ? educationCard(db, project.educationId) : null;
  const discovery = purpose === "topic_suggestions";
  const mode: TopicMode = extra.topicMode === "project" ? "project" : "broad";
  if (discovery && mode === "project" && !active) return null;
  const aware = discovery || purpose === "interview_questions";
  const activeCard = aware && active ? (active.id === linked?.id ? linked : educationCard(db, active.id)) : null;
  const compass = compassOf(db);
  const writing = purpose === "article_synthesis" || purpose === "article_draft" || purpose === "article_revision";
  const founderAnswers = turnsOf(db, projectId).filter((turn) => turn.sourceType === "founder_answer" && turn.text.trim());
  const answerScope = writing ? founderAnswers : founderAnswers.slice(-3);
  const sessionQuery = [project.topic, project.instructions, extra.revisionNote, extra.refine?.title, extra.refine?.note, ...answerScope.map((turn) => turn.text)].filter(Boolean).join("\n");
  const query = discovery && mode === "project"
    ? [sessionQuery, project.notes, activeCard?.title, activeCard?.transformation, activeCard?.reader_problem, activeCard?.areas, activeCard?.gaps].filter(Boolean).join("\n")
    : sessionQuery;
  const source = sourcePostBrief(db, str(get(db, "SELECT source_post_id FROM article_projects WHERE id=?", [projectId])?.source_post_id));
  const prefer = purpose === "article_draft" ? storedSynthesis(db, projectId)?.knowledge_used || [] : [];
  const knowledge = articlePassages(db, projectId, query, large ? LIMITS.knowledgeLarge : LIMITS.knowledgeInterview, large ? LIMITS.excerptLarge : LIMITS.excerptInterview, discovery, prefer, discovery && mode === "broad");
  const published = publishedAvoid(db, query, large ? LIMITS.publishedLarge : LIMITS.publishedInterview);
  const versions = versionsOf(db, projectId);
  const current = versions.find((version) => version.id === project.currentVersionId);
  const approved = versions.find((version) => version.id === project.approvedVersionId);
  const decisions = decisionsOf(db, projectId).filter((item) => item.proposed || item.founder).map((item) => ({
    key: item.key, state: item.state, proposed: item.proposed, founder_text: item.state === "accepted" || item.state === "edited" ? (item.founder || item.proposed) : "",
  }));
  const priorTopics = discovery ? all(db, "SELECT result_json FROM article_requests WHERE purpose='topic_suggestions' AND status='completed' ORDER BY id DESC LIMIT 8")
    .flatMap((row) => {
      try { return (JSON.parse(str(row.result_json)).topics || []) as { title?: string; central_idea?: string }[]; } catch { return []; }
    }) : [];
  const pr34Guidance = GUIDANCE + (purpose === "interview_questions" ? INTERVIEW_BATCH : discovery ? TOPIC_GUIDANCE : "");
  let guidance = pr34Guidance + (source ? SOURCE_NOTE : "");
  const base = {
    v: 1, job: purpose, request_id: requestId, transport: PRIVATE_WRITE, project_id: projectId,
    pillars: BRAND_PILLARS, guidance, topic: project.topic, topic_why: "",
    compass: { reader: clip(compass.reach, 300), struggle: clip(compass.struggle, 300), voice: clip(compass.mine, 300) },
    session: sessionOf(db, projectId), notes: project.notes, custom_instruction: project.instructions, count,
    ...(aware ? {
      education_active: !discovery || mode === "project" ? activeCard : null,
      education_for_article: linked && (!discovery || mode === "project") ? { id: linked.id, title: linked.title } : null,
      ...(!discovery && (active || linked) ? { education_note: EDUCATION_QUESTION } : discovery && mode === "project" ? { education_note: EDUCATION_TOPIC } : {}),
    } : {}),
    ...(purpose === "topic_suggestions" ? {
      avoid_topics: [...new Set(priorTopics.map(row => row.title).filter((item): item is string => !!item))],
      avoid_arguments: [...new Set(priorTopics.map(row => row.central_idea).filter((item): item is string => !!item))],
      ...(extra.refine ? { refine: extra.refine } : {}),
    } : {}),
    ...(purpose === "article_synthesis" || purpose === "article_draft" || purpose === "article_revision" ? { decisions } : {}),
    ...(purpose === "article_revision" && current ? { current_title: current.title, current_body: current.body, section: extra.section || "", revision_note: extra.revisionNote || "" } : {}),
    ...(purpose === "supporting_content" && approved ? { approved_version_id: approved.id, approved_title: approved.title, approved_body: approved.body } : {}),
  };
  const row = get(db, "SELECT topic_why FROM article_projects WHERE id=?", [projectId]);
  base.topic_why = str(row?.topic_why);
  let learn: ReturnType<typeof learningBrief> | ReturnType<typeof compactLearning> | undefined = learningBrief(db, query, knowledge);
  let know = knowledge;
  let pubs = published;
  const target = purpose === "interview_questions" ? INTERVIEW_BRIEF_BYTES : LARGE_BRIEF_BYTES;
  // Reserve the selected knowledge before adding optional discovery or craft sections.
  const reservedBase = { ...base, guidance: pr34Guidance };
  const reserved = () => ({ ...reservedBase, knowledge: know, published: pubs, ...(learn ? { writing_learning: learn } : {}) });
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  while (size(reserved()) > target) {
    if (know.length) { know = know.slice(0, -1); continue; }
    if (pubs.length) { pubs = pubs.slice(0, -1); continue; }
    if (learn && !("compact" in learn)) { learn = compactLearning(learn); continue; }
    break;
  }
  const reservedKnowledge = know;
  const reservedPublished = pubs;
  const reservedLearning = learn;
  if (options.reserveOnly) {
    return { ...reserved(), trims: [] as { section: string; kept: number; dropped: number }[] };
  }
  const now = options.now || new Date();
  let resonant = discovery ? resonantForBrief(db, now) : [];
  let explored = discovery ? [...new Set([...exploredArguments(db), ...all(db,
    "SELECT id FROM article_projects WHERE trim(synthesis_json)!='' ORDER BY updated_at DESC LIMIT 8")
    .map(row => clip(storedSynthesis(db, Number(row.id))?.central_argument || "", 160)).filter(Boolean)])] : [];
  let feedback = purpose === "topic_suggestions" ? audienceNotes(db) : [];
  let signals = discovery ? discoverySignals(db, mode, now, options.discoveryFeeds) : undefined;
  if (signals && !resonant.some(item => item.reach_ratio != null))
    signals.limitations.push("No above-usual founder reach is supported by the stored, age-comparable measurements.");
  if (signals && !reservedKnowledge.length)
    signals.limitations.push("No eligible local knowledge passages were selected for this request.");
  const projectGaps = !discovery ? [] : mode === "project" && activeCard ? [{
    id: "project:" + activeCard.id, label: activeCard.title, text: activeCard.gaps || activeCard.transformation || activeCard.title, url: "",
  }] : listEducation(db).filter(project => project.gaps.trim()).slice(0, 6).map(project => ({
    id: "project:" + project.id, label: clip(project.title, 160), text: clip(project.gaps, 500), url: "",
  }));
  let sourceText = source?.text || "";
  let continuity = writing ? narrativeContinuity(db, projectId) : null;
  let context = purpose === "article_draft" ? synthesisContext(db, projectId) : null;
  const craft = writing || discovery ? craftBundle(db,writing ? query : undefined) : null;
  const methodReference = craft?.method.reference || null;
  let brainText = craft?.brain || "";
  let mapText = craft?.map || "";
  const contentStrategy = craft ? (craft.master.text ? { source: craft.master.source, text: craft.master.text } : null) : undefined;
  const loadWarnings = craft?.warnings || [];
  const readerTransformation = writing ? READER_TRANSFORMATION : "";
  const trims: { section: string; kept: number; dropped: number }[] = [];
  const mark = (section: string, before: number, after: number) => {
    const dropped = before - after;
    if (dropped <= 0) return;
    const existing = trims.find((item) => item.section === section);
    if (existing) { existing.kept = after; existing.dropped += dropped; }
    else trims.push({ section, kept: after, dropped });
  };
  if (methodReference && craft && craft.method.dropped > 0) {
    const kept = methodReference.writing_methods.length + methodReference.voice_long_form.length;
    mark("method_reference", kept + craft.method.dropped, kept);
  }
  if (craft && craft.master.dropped > 0 && craft.master.text) {
    mark("content_strategy", craft.master.text.length + craft.master.dropped, craft.master.text.length);
  }
  const document = () => ({
    ...base,
    guidance,
    ...(purpose === "topic_suggestions" ? {
      interests: getDirection(db).interests,
      resonant_posts: resonant,
      explored_arguments: explored,
      audience_feedback: feedback,
      ...(signals ? { discovery: { ...signals, project_gaps: projectGaps } } : {}),
    } : {}),
    ...(readerTransformation ? { reader_transformation: readerTransformation } : {}),
    ...(writing ? { development_instructions: DEVELOPMENT_INSTRUCTIONS } : {}),
    ...(methodReference ? { method_reference: methodReference } : {}),
    ...(craft ? { content_strategy: contentStrategy, load_warnings: loadWarnings, strategy_context: { strategy_brain: brainText || null, content_map: mapText || null } } : {}),
    ...(continuity ? { narrative_continuity: continuity } : {}),
    ...(context ? { synthesis_context: context } : {}),
    ...(source ? { source_post: { ...source, text: sourceText } } : {}),
    knowledge: reservedKnowledge,
    published: reservedPublished,
    ...(reservedLearning ? { writing_learning: reservedLearning } : {}),
    trims,
  });
  while (size(document()) > target) {
    const currentSignals = signals;
    if (currentSignals) {
      const optional = (["creator_posts", "trends", "audience_replies", "audience_notes"] as const).find(key => currentSignals[key].length);
      if (optional) {
        const before = currentSignals[optional].length;
        signals = { ...currentSignals, [optional]: currentSignals[optional].slice(0, -1) };
        mark(optional, before, before - 1);
        continue;
      }
    }
    if (resonant.length) { const before = resonant.length; resonant = resonant.slice(0, -1); mark("resonant_posts", before, resonant.length); continue; }
    if (explored.length) { const before = explored.length; explored = explored.slice(0, -1); mark("explored_arguments", before, explored.length); continue; }
    if (feedback.length) { const before = feedback.length; feedback = feedback.slice(0, -1); mark("audience_feedback", before, feedback.length); continue; }
    if (source && sourceText.length > 700) { const before = sourceText.length; sourceText = clip(sourceText, 700); mark("source_post", before, sourceText.length); continue; }
    if (guidance !== pr34Guidance) { mark("guidance_note", guidance.length, pr34Guidance.length); guidance = pr34Guidance; continue; }
    if (brainText) { const before = brainText.length; brainText = ""; mark("strategy_brain", before, 0); continue; }
    if (mapText) { const before = mapText.length; mapText = ""; mark("content_map", before, 0); continue; }
    if (continuity?.explored_arguments.length) {
      const before = continuity.explored_arguments.length;
      continuity = { ...continuity, explored_arguments: continuity.explored_arguments.slice(0, -1) };
      mark("explored_arguments", before, continuity.explored_arguments.length);
      continue;
    }
    if (continuity && continuity.prior_articles.length > MIN_PRIOR_ARGUMENTS) {
      const before = continuity.prior_articles.length;
      continuity = { ...continuity, prior_articles: continuity.prior_articles.slice(0, -1) };
      mark("prior_articles", before, continuity.prior_articles.length);
      continue;
    }
    if (context?.emerging_arguments.length) {
      const before = context.emerging_arguments.length;
      context = { ...context, emerging_arguments: context.emerging_arguments.slice(0, -1) };
      mark("synthesis_context", before, context.emerging_arguments.length);
      continue;
    }
    if (context && context.unresolved_questions.length) {
      const before = context.unresolved_questions.length;
      context = { ...context, unresolved_questions: context.unresolved_questions.slice(0, -1) };
      mark("synthesis_context", before, context.unresolved_questions.length);
      continue;
    }
    if (context && context.gaps.length) {
      const before = context.gaps.length;
      context = { ...context, gaps: context.gaps.slice(0, -1) };
      mark("synthesis_context", before, context.gaps.length);
      continue;
    }
    break;
  }
  const built = document();
  if (Buffer.byteLength(JSON.stringify(built)) > HARD_BRIEF_BYTES) return null;
  return built;
}

function readStrategyFile(filePath: string) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function craftBundle(db: DB, articleVoiceQuery?: string) {
  const pages = listKnowledge(db);
  const allow = craftAllowlist({
    article_methods_page_id: getSetting(db, "article_methods_page_id"),
    article_voice_page_id: getSetting(db, "article_voice_page_id"),
    content_strategy_page_id: getSetting(db, "content_strategy_page_id"),
  });
  const method = buildMethodReference(pages, allow, undefined, articleVoiceQuery);
  const configured = getSetting(db, "content_strategy_path");
  const notion = pages.find((page) => allow.contentStrategy.some((id) => id.toLowerCase() === page.notionId.toLowerCase()));
  const master = masterStrategyFrom(readStrategyFile(configured || MASTER_STRATEGY_PATH), notion?.body || null);
  const brainPage = pages.find((page) => allow.strategyBrain.some((id) => id.toLowerCase() === page.notionId.toLowerCase()) || /strategy brain/i.test(page.title));
  const mapPage = pages.find((page) => allow.contentMap.some((id) => id.toLowerCase() === page.notionId.toLowerCase()) || /content map v2/i.test(page.title));
  const brain = brainPage ? strategyContextText(brainPage.body) : { text: "", dropped: 0 };
  const map = mapPage ? strategyContextText(mapPage.body) : { text: "", dropped: 0 };
  const warnings = [...method.reference.warnings];
  if (master.warning) warnings.push(master.warning);
  if (!brainPage) warnings.push("Strategy Brain is not on this machine.");
  if (!mapPage) warnings.push("Content Map v2 (ADOPTED) is not on this machine.");
  return { method, master, brain: brain.text, map: map.text, warnings };
}

export function passagesFromBrief(brief: Record<string, unknown>): Passage[] {
  const knowledge = Array.isArray(brief.knowledge) ? brief.knowledge.filter((item): item is Passage => !!item && typeof item === "object" && typeof (item as Passage).id === "string") : [];
  const session = Array.isArray(brief.session) ? brief.session : [];
  const answers = session.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { source_type?: string; cite?: string; text?: string };
    if (row.source_type !== "founder_answer" || !row.cite || !row.text) return [];
    return [{ id: row.cite, label: "Founder answer", role: "founder answer", url: "", text: row.text }];
  });
  const published = Array.isArray(brief.published) ? brief.published.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { id?: string; excerpt?: string };
    if (!row.id || !row.excerpt) return [];
    const postId = row.id.startsWith("post:") ? row.id.slice(5) : "";
    return [{ id: row.id, label: "Published post", role: "published post", url: postId ? `https://x.com/VaibhavCreates/status/${postId}` : "", text: row.excerpt }];
  }) : [];
  return [...knowledge, ...answers, ...published];
}

function preconditions(db: DB, projectId: number, purpose: ArticlePurpose, count: number, educationId = 0, postId = "") {
  if (purpose === "post_rewrite") {
    if (!sourcePostBrief(db, postId)?.text.trim()) return "That post is not on this machine.";
    return "";
  }
  if (purpose === "project_synthesis") {
    if (!educationCard(db, educationId)) return "That educational project is not on this machine.";
    if (!educationArticles(db, educationId).some((article) => article.topic.trim())) return "Associate an article that has a topic before asking for a review.";
    return "";
  }
  const project = projectTopic(db, projectId);
  if (!project) return "That article project is not on this machine.";
  if (project.status === "posted" && purpose !== "topic_suggestions") return "This article was already marked as posted.";
  if ((purpose === "interview_questions" || purpose === "article_synthesis" || purpose === "article_draft") && !project.topic.trim()) return "Choose a topic first.";
  if (purpose === "interview_questions" && (count < 1 || count > LIMITS.questionsPerRequest)) return `Ask between 1 and ${LIMITS.questionsPerRequest} questions at a time.`;
  if ((purpose === "interview_questions" || purpose === "article_synthesis") && (project.status === "approved" || project.status === "posted")) return "This session is already approved. Start tomorrow's preparation for a new article.";
  if (purpose === "article_revision" && !project.currentVersionId) return "There is no draft to revise yet.";
  if (purpose === "article_draft" && project.approvedVersionId) return "The final article is already approved.";
  if (purpose === "supporting_content" && !project.approvedVersionId) return "Approve the final article before preparing supporting content.";
  return "";
}

export type DispatchResult = { ok: true; requestId: string; duplicate: boolean } | { ok: false; message: string };

export async function dispatchArticle(db: DB, env: Env, fetchImpl: typeof fetch, input: {
  projectId: number; educationId?: number; postId?: string; purpose: ArticlePurpose; count?: number; refine?: { title: string; note: string }; topicMode?: TopicMode; section?: string; revisionNote?: string;
}, now = new Date(), checkKnowledge?:()=>Promise<string>): Promise<DispatchResult> {
  const count = input.purpose === "topic_suggestions" ? (input.refine ? 1 : 3) : input.purpose === "interview_questions" ? input.count ?? 5 : input.purpose === "post_rewrite" ? 1 : 0;
  const educationId = input.educationId || 0;
  const postId = input.postId || "";
  const blocked = preconditions(db, input.projectId, input.purpose, count, educationId, postId);
  if (blocked) return { ok: false, message: blocked };
  const note = (message: string) => {
    if (input.purpose === "post_rewrite" && postId) setPostNote(db, postId, message);
    else if (educationId && input.purpose === "project_synthesis") setEducationNote(db, educationId, message);
    else if (input.projectId) setWriterNote(db, input.projectId, message);
  };
  if (input.purpose === "topic_suggestions" && input.topicMode === "project" && !activeEducation(db)) {
    const message = "Choose an active educational project before requesting project topics.";
    note(message);
    return { ok: false, message };
  }
  if (env.ARTICLE_WORKFLOW !== "1") {
    const message = input.purpose === "post_rewrite"
      ? "The writer is not switched on (ARTICLE_WORKFLOW=1). Nothing was sent, and nothing was posted."
      : "The article writer is not switched on (ARTICLE_WORKFLOW=1). Nothing was sent. Your answers are still saved.";
    note(message);
    return { ok: false, message };
  }
  const url = env.ACC_ROUTINE_WEBHOOK_URL?.trim() || "";
  const secret = env.ACC_ROUTINE_WEBHOOK_KEY?.trim() || "";
  if (!url || !secret || !notionToken({ ACC_NOTION_TOKEN: env.ACC_NOTION_TOKEN })) {
    const message = "Writer settings are missing. Nothing was sent. Your answers are still saved.";
    note(message);
    return { ok: false, message };
  }
  if (pendingSample(db)) {
    const message = "A Study write is still open. Wait for it, or release it in Write, before sending an article request.";
    note(message);
    return { ok: false, message };
  }
  if (checkKnowledge) {
    const freshness=await checkKnowledge();
    const message=freshness || (pendingSample(db) ? "A Study write is still open. Wait for it before sending an article request." : "");
    if (message) {note(message);return {ok:false,message};}
  }
  const requestId = randomUUID();
  let claimed: { request: StoredRequest; fresh: boolean };
  db.exec("BEGIN IMMEDIATE");
  try {
    claimed = claimArticleRequest(db, input.purpose === "project_synthesis" || input.purpose === "post_rewrite" ? 0 : input.projectId, input.purpose, count, requestId, educationId, input.purpose === "post_rewrite" ? postId : "");
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  if (!claimed.fresh) {
    const same = input.purpose === "post_rewrite"
      ? claimed.request.purpose === "post_rewrite" && claimed.request.postId === postId
      : claimed.request.projectId === input.projectId && claimed.request.purpose !== "post_rewrite";
    if (!same) {
      const message = "Another article request is still open. Wait for it to finish before sending a new one.";
      note(message);
      return { ok: false, message };
    }
    return { ok: true, requestId: claimed.request.requestId, duplicate: true };
  }
  if (input.purpose === "post_rewrite" && postId) setPostNote(db, postId, "");
  const brief = input.purpose === "project_synthesis"
    ? buildProjectBrief(db, educationId, requestId)
    : input.purpose === "post_rewrite"
      ? buildRewriteBrief(db, postId, requestId)
      : buildArticleBrief(db, input.projectId, input.purpose, requestId, count, input, { now });
  if (!brief) {
    updateArticleRequest(db, requestId, { status: "provider_unavailable", errorCode: "brief_too_large", errorDetail: BRIEF_HARD_STOP });
    return { ok: false, message: BRIEF_HARD_STOP };
  }
  const briefJson = JSON.stringify(brief);
  updateArticleRequest(db, requestId, { briefJson, briefSha: createHash("sha256").update(briefJson).digest("hex"), status: "prepared" });
  let pointer: Awaited<ReturnType<typeof prepareNotionWrite>>;
  try {
    pointer = await prepareNotionWrite(env, fetchImpl, requestId, brief);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "The private brief could not be prepared.";
    updateArticleRequest(db, requestId, { status: "provider_unavailable", errorCode: "brief_not_sent", errorDetail: detail });
    return { ok: false, message: `${detail} Nothing was sent.` };
  }
  if (articleRequest(db, requestId)?.status !== "prepared") return { ok: true, requestId, duplicate: false };
  const wire = { ...pointer, purpose: input.purpose };
  updateArticleRequest(db, requestId, {
    briefPage: pointer.brief_page_id, resultPage: pointer.result_page_id, wireJson: JSON.stringify(wire), status: "sent", sentAt: new Date(now).toISOString(),
  });
  const header = env.ACC_ROUTINE_WEBHOOK_HEADER?.trim() || "Authorization";
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", [header]: `Bearer ${secret}` },
      body: JSON.stringify(wire),
      signal: AbortSignal.timeout(ARTICLE_ACK_TIMEOUT_MS),
    });
    if (!response.ok) {
      const status = response.status >= 500 || response.status === 408 ? "provider_unavailable" : "rejected";
      updateArticleRequest(db, requestId, { status, errorCode: "webhook_http", errorDetail: `Writer webhook returned HTTP ${response.status}.` });
      return { ok: false, message: `Writer webhook returned HTTP ${response.status}. Nothing new will be sent until you ask.` };
    }
    updateArticleRequest(db, requestId, { status: "awaiting_response" });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    updateArticleRequest(db, requestId, timedOut
      ? { status: "awaiting_acknowledgement", errorDetail: "The webhook acknowledgement timed out. Check for a response before trying again." }
      : { status: "provider_unavailable", errorCode: "webhook_unreachable", errorDetail: "The writer webhook could not be reached." });
    return { ok: false, message: timedOut ? "No acknowledgement came back. Check for a response before trying again." : "The writer webhook could not be reached. Nothing new was confirmed." };
  }
  return { ok: true, requestId, duplicate: false };
}

function askedQuestions(db: DB, projectId: number) {
  return turnsOf(db, projectId).filter((turn) => turn.sourceType === "ai_question").map((turn) => turn.text);
}

function applyDelivery(db: DB, request: StoredRequest, delivery: ReturnType<typeof parseArticleDelivery>) {
  if (!delivery.ok) {
    updateArticleRequest(db, request.requestId, {
      status: delivery.usageLimit ? "usage_limit" : "rejected",
      errorCode: delivery.code,
      errorDetail: delivery.detail,
      completedAt: new Date().toISOString(),
    });
    return;
  }
  if (delivery.kind === "topics") {
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify({ topics: delivery.topics }), completedAt: new Date().toISOString() });
    return;
  }
  if (delivery.kind === "questions") {
    const have = new Set(askedQuestions(db, request.projectId));
    const fresh = delivery.questions.filter((question) => !have.has(question));
    if (fresh.length) {
      const instruction = str(get(db, "SELECT custom_instructions FROM article_projects WHERE id=?", [request.projectId])?.custom_instructions);
      addArticleQuestions(db, request.projectId, fresh, instruction);
    }
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify({ questions: delivery.questions }), completedAt: new Date().toISOString() });
    return;
  }
  if (delivery.kind === "synthesis") {
    storeSynthesis(db, request.projectId, request.requestId, delivery.synthesis);
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify(delivery.synthesis), completedAt: new Date().toISOString() });
    return;
  }
  if (delivery.kind === "draft") {
    if (!get(db, "SELECT id FROM article_versions WHERE request_id=? AND source_type='ai_draft'", [request.requestId])) {
      addArticleVersion(db, request.projectId, "ai_draft", request.requestId, delivery.title, delivery.body, 0, true);
    }
    markArticleDeveloping(db, request.projectId);
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify({ title: delivery.title, body: delivery.body }), completedAt: new Date().toISOString() });
    return;
  }
  if (delivery.kind === "revision") {
    if (!get(db, "SELECT id FROM article_versions WHERE request_id=? AND source_type='ai_draft'", [request.requestId])) {
      const current = projectTopic(db, request.projectId)?.currentVersionId || 0;
      addArticleVersion(db, request.projectId, "ai_draft", request.requestId, "", delivery.body, current, false);
    }
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify({ body: delivery.body, note: delivery.note }), completedAt: new Date().toISOString() });
    return;
  }
  if (delivery.kind === "project_synthesis") {
    saveEducationSynthesis(db, request.educationId, delivery.synthesis);
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify(delivery.synthesis), completedAt: new Date().toISOString() });
    return;
  }
  if (delivery.kind === "post_rewrite") {
    const original = str(get(db, "SELECT text FROM content_posts WHERE id=?", [request.postId])?.text);
    if (!request.postId || rewriteRepeats(original, delivery.text)) {
      const detail = "The draft repeats the original post, so it was not kept. Nothing was posted.";
      updateArticleRequest(db, request.requestId, { status: "rejected", errorCode: "paraphrase", errorDetail: detail, completedAt: new Date().toISOString() });
      if (request.postId) setPostNote(db, request.postId, detail);
      return;
    }
    saveRewrite(db, request.postId, request.requestId, delivery.angle, delivery.text);
    updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify({ angle: delivery.angle, text: delivery.text }), completedAt: new Date().toISOString() });
    return;
  }
  const approved = projectTopic(db, request.projectId)?.approvedVersionId || 0;
  storeSupport(db, request.projectId, approved, request.requestId, delivery.script, delivery.cues, delivery.caption, delivery.posts);
  if (delivery.knowledge) mergeArticleKnowledge(db, request.projectId, delivery.knowledge);
  updateArticleRequest(db, request.requestId, { status: "completed", resultJson: JSON.stringify({ script: delivery.script, x_caption: delivery.caption, posts: delivery.posts, cues: delivery.cues }), completedAt: new Date().toISOString() });
}

export async function refreshArticleRequest(db: DB, env: Env, fetchImpl: typeof fetch, requestId: string, now = new Date()): Promise<StoredRequest | null> {
  const current = articleRequest(db, requestId);
  if (!current) return null;
  if (current.status === "completed" || current.status === "usage_limit" || current.status === "rejected" || current.status === "provider_unavailable") return current;
  if (!current.resultPage || current.status === "prepared") return current;
  let json: string | null = null;
  try {
    json = await readNotionDocument(env, fetchImpl, requestId, current.resultPage);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "The result page could not be read.";
    if (current.status === "awaiting_response" || current.status === "awaiting_acknowledgement" || current.status === "sent") {
      updateArticleRequest(db, requestId, { errorDetail: detail });
    }
    return articleRequest(db, requestId);
  }
  if (json === null) {
    const started = Date.parse(current.sentAt || current.createdAt);
    const waiting = current.status === "awaiting_response" || current.status === "awaiting_acknowledgement" || current.status === "sent" || current.status === "timed_out";
    if (waiting && Number.isFinite(started) && now.getTime() - started >= ARTICLE_RESPONSE_TIMEOUT_MS && current.status !== "timed_out") {
      updateArticleRequest(db, requestId, { status: "timed_out", errorCode: "", errorDetail: "No response arrived before the timeout." });
    }
    return articleRequest(db, requestId);
  }
  if (Buffer.byteLength(json) > RESULT_BYTES) {
    updateArticleRequest(db, requestId, { status: "rejected", errorCode: "invalid_result", errorDetail: "The result is larger than the allowed response.", resultJson: "" });
    return articleRequest(db, requestId);
  }
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { raw = null; }
  const brief = (() => { try { return JSON.parse(current.briefJson) as Record<string, unknown>; } catch { return {}; } })();
  updateArticleRequest(db, requestId, { status: "response_received", resultJson: json });
  const passages = passagesFromBrief(brief);
  const delivery = parseArticleDelivery({
    purpose: current.purpose, requestId, count: current.count || 1, raw, asked: askedQuestions(db, current.projectId), passages,
    ...(current.purpose === "topic_suggestions" ? {
      topicEvidence: discoveryEvidence(brief, passages),
      avoidArguments: (brief.refine ? [] : [brief.avoid_arguments, brief.explored_arguments]).flatMap(rows =>
        Array.isArray(rows) ? rows.filter((item): item is string => typeof item === "string") : []),
    } : {}),
    articleIds: Array.isArray(brief.articles) ? brief.articles.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const id = Number((item as { id?: unknown }).id);
      return Number.isInteger(id) && id > 0 ? [id] : [];
    }) : [],
  });
  if (delivery.ok) {
    updateArticleRequest(db, requestId, { status: "validated" });
    rememberKnowledge(db, current.projectId, passagesFromBrief(brief).map((passage) => passage.id).filter((id) => json.includes(id)));
  }
  const latest = articleRequest(db, requestId);
  if (!latest || latest.status === "completed" || latest.status === "usage_limit" || latest.status === "rejected") return latest;
  applyDelivery(db, latest, delivery);
  return articleRequest(db, requestId);
}
