import { quotationIssue } from "./notion-quotation";
import { quotedUrl } from "./study-v3-result";
import { USAGE_LIMIT_CODE, type ArticlePurpose } from "./article-status";
import type { TopicBasis, TopicEvidence, TopicSuggestion } from "./article-discovery";

// Byte budgets for the private brief. Interview stays compact. Discovery,
// synthesis and drafts may be larger. Founder answers are never truncated to
// meet a target; optional knowledge is dropped first.
export const INTERVIEW_BRIEF_BYTES = 48_000;
export const LARGE_BRIEF_BYTES = 160_000;
export const HARD_BRIEF_BYTES = 180_000;
export const RESULT_BYTES = 120_000;

export const LIMITS = {
  topicTitle: 200,
  topicWhy: 500,
  question: 2_000,
  questionsPerRequest: 8,
  titleOptions: 6,
  outlineItems: 12,
  listItems: 12,
  body: 60_000,
  script: 4_000,
  caption: 600,
  post: 500,
  rewrite: 2_000,
  cue: 300,
  note: 500,
  detail: 500,
  scriptWordsMin: 60,
  scriptWordsMax: 180,
  knowledgeInterview: 6,
  knowledgeLarge: 20,
  excerptInterview: 700,
  excerptLarge: 1800,
  publishedInterview: 8,
  publishedLarge: 12,
  publishedExcerpt: 280,
} as const;

const NOTION_HOSTS = ["www.notion.so", "notion.so", "app.notion.com", "www.notion.com", "notion.com"];
const REF_USES = ["structure", "voice", "claim", "background", "context", "insight"];
const TOPIC_BASES: readonly TopicBasis[] = ["demand_led", "audience_led", "knowledge_led", "project_led"];

export type Passage = { id: string; label: string; role: string; url: string; text: string };
export type Ref = { id: string; label: string; url?: string; use: string; origin_url?: string };
export type Claim = { text: string; type: string; by: string[] };

export type Synthesis = {
  central_argument: string;
  title_options: string[];
  reader_problem: string;
  outline: string[];
  emerging_arguments: string[];
  personal_examples: string[];
  unresolved_questions: string[];
  gaps: string[];
  knowledge_used: string[];
};

export type KnowledgeExtract = {
  central_argument: string;
  reader_problem: string;
  key_insights: string[];
  personal_experiences: string[];
  practical_implications: string[];
};

export type ProjectSynthesis = {
  recurring_themes: string[];
  original_arguments: string[];
  related_articles: { ids: number[]; how: string }[];
  repeated_material: string[];
  contradictions: string[];
  missing_knowledge: string[];
  potential_assets: string[];
  next_topics: { title: string; why: string }[];
  readiness: { level: "early" | "forming" | "ready_to_review" | "asset_possible"; note: string };
};

export type ArticleDelivery =
  | { ok: true; kind: "topics"; topics: TopicSuggestion[] }
  | { ok: true; kind: "questions"; questions: string[] }
  | { ok: true; kind: "synthesis"; synthesis: Synthesis }
  | { ok: true; kind: "draft"; title: string; body: string; refs: Ref[]; claims: Claim[] }
  | { ok: true; kind: "revision"; body: string; note: string; refs: Ref[]; claims: Claim[] }
  | { ok: true; kind: "support"; script: string; cues: { at: string; show: string }[]; caption: string; posts: { angle: string; text: string }[]; knowledge?: KnowledgeExtract }
  | { ok: true; kind: "project_synthesis"; synthesis: ProjectSynthesis }
  | { ok: true; kind: "post_rewrite"; angle: string; text: string }
  | { ok: false; code: string; detail: string; usageLimit: boolean };

const obj = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function fail(code: string, detail: string, usageLimit = code === USAGE_LIMIT_CODE): ArticleDelivery {
  return { ok: false, code, detail, usageLimit };
}

function externalSource(passage: Passage | undefined) {
  return !!passage && (passage.id.startsWith("notion:") || passage.id.startsWith("note:")) && roleLetter(passage.role) !== "f";
}

function questionKey(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
}

function words(value: string) {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

function roleLetter(role: string) {
  if (role === "documented founder experience" || role === "f") return "f";
  if (role === "writing guidance" || role === "g") return "g";
  return "x";
}

function plainHttps(value: unknown): value is string {
  if (typeof value !== "string" || !value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password && !url.port;
}

function notionUrl(id: string, url: unknown) {
  if (typeof url !== "string" || !URL.canParse(url)) return false;
  const parsed = new URL(url);
  const pid = id.slice("notion:".length).replaceAll("-", "").toLowerCase();
  return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port &&
    NOTION_HOSTS.includes(parsed.hostname) &&
    parsed.pathname.replaceAll("-", "").replace(/\/$/, "").toLowerCase().endsWith(pid);
}

function refIssues(refs: Ref[], passages: Passage[]): string[] {
  const issues: string[] = [];
  const known = new Map(passages.map((passage) => [passage.id, passage]));
  const seen = new Set<string>();
  refs.forEach((ref) => {
    if (!text(ref.id) || !text(ref.label) || !text(ref.use) || !REF_USES.includes(ref.use)) {
      issues.push(`ref ${ref.id || "?"}: id, label and use must be set`);
      return;
    }
    if (seen.has(ref.id)) issues.push(`ref ${ref.id}: duplicate id`);
    seen.add(ref.id);
    if (ref.id.startsWith("x:")) {
      issues.push(`ref ${ref.id}: x: is not used on article jobs. Attribute a third-party quotation with a notion: ref and origin_url.`);
      return;
    }
    const passage = known.get(ref.id);
    if (!passage) {
      issues.push(`ref ${ref.id}: not a source in this request`);
      return;
    }
    if ("origin_url" in ref && !ref.id.startsWith("notion:")) {
      issues.push(`ref ${ref.id}: origin_url is only allowed on a notion: ref`);
      return;
    }
    if (ref.id.startsWith("notion:")) {
      if (!notionUrl(ref.id, ref.url)) issues.push(`ref ${ref.id}: url must be that page's Notion URL`);
      if (ref.use === "claim" && roleLetter(passage.role) !== "f") issues.push(`ref ${ref.id}: use claim needs a documented founder experience page`);
      if ("origin_url" in ref) {
        if (!plainHttps(ref.origin_url)) issues.push(`ref ${ref.id}: origin_url must be a plain https URL with no username, password, or port`);
        else if (!quotedUrl(passage.text, ref.origin_url)) issues.push(`ref ${ref.id}: origin_url must occur verbatim in that Notion source's brief text, as its own URL token`);
      }
      return;
    }
    if (/^post:\d+$/.test(ref.id)) {
      const want = `https://x.com/VaibhavCreates/status/${ref.id.slice(5)}`;
      if (ref.url !== want) issues.push(`ref ${ref.id}: url must be ${want}`);
      return;
    }
    if (/^note:\d+$/.test(ref.id)) {
      if (ref.use === "claim" && roleLetter(passage.role) !== "f") issues.push(`ref ${ref.id}: use claim needs a documented founder experience page. A pasted note supports framing only.`);
      return;
    }
    if (!/^(?:answer|argument):\d+:\d+$/.test(ref.id) && !/^(?:journal|idea|note):\d+$/.test(ref.id)) {
      issues.push(`ref ${ref.id}: id prefix is not allowed`);
    }
  });
  return issues;
}

function citationIssues(sample: string, refs: Ref[], claims: Claim[], passages: Passage[]): string {
  const structural = refIssues(refs, passages);
  if (structural.length) return structural.join("; ");
  const pages = passages.filter((passage) => passage.id.startsWith("notion:")).map((passage) => ({
    id: passage.id, r: roleLetter(passage.role), text: passage.text,
  }));
  const quote = quotationIssue({ sample }, refs, claims, pages);
  if (quote) return quote;
  for (const [index, claim] of claims.entries()) {
    if (!text(claim.text) || !text(claim.type) || !Array.isArray(claim.by)) return `claims[${index}] needs text, a type, and a by array`;
    for (const id of claim.by) {
      const passage = passages.find((item) => item.id === id);
      if (!passage && !refs.some((ref) => ref.id === id)) return `claims[${index}] cites ${id}, which was not in this request`;
      if (externalSource(passage) && claim.type !== "framing") return `claims[${index}] (${claim.type}) by ${id} is not supported: external knowledge is framing`;
    }
  }
  return "";
}

function asRefs(value: unknown): Ref[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const refs: Ref[] = [];
  for (const item of value) {
    if (!obj(item)) return null;
    const ref: Ref = { id: String(item.id || ""), label: String(item.label || ""), use: String(item.use || "") };
    if (typeof item.url === "string") ref.url = item.url;
    if ("origin_url" in item) ref.origin_url = typeof item.origin_url === "string" ? item.origin_url : "";
    refs.push(ref);
  }
  return refs;
}

function asClaims(value: unknown): Claim[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const claims: Claim[] = [];
  for (const item of value) {
    if (!obj(item) || !Array.isArray(item.by)) return null;
    claims.push({ text: String(item.text || ""), type: String(item.type || ""), by: item.by.map((id) => String(id)) });
  }
  return claims;
}

function strings(value: unknown, max: number, itemMax: number): string[] | null {
  if (!Array.isArray(value) || value.length > max || value.some((item) => typeof item !== "string" || !item.trim() || item.length > itemMax)) return null;
  return value as string[];
}

export function parseArticleDelivery(input: {
  purpose: ArticlePurpose;
  requestId: string;
  count: number;
  raw: unknown;
  asked: string[];
  passages: Passage[];
  articleIds?: number[];
  topicEvidence?: ReadonlyMap<string, TopicEvidence>;
  avoidArguments?: string[];
}): ArticleDelivery {
  if (typeof input.raw === "string" && Buffer.byteLength(input.raw) > RESULT_BYTES) return fail("invalid_result", "The result is larger than the allowed response.");
  const raw = input.raw;
  if (!obj(raw)) return fail("invalid_result", "The result is not a JSON object.");
  if (raw.v !== 1 || raw.job !== input.purpose || raw.request_id !== input.requestId) return fail("invalid_result", "The result job, version or request id does not match.");
  if (typeof raw.generated_at !== "string" || !Number.isFinite(Date.parse(raw.generated_at))) return fail("invalid_result", "The result needs an ISO generated_at.");
  if (raw.status === "rejected") {
    const extra = Object.keys(raw).filter((key) => !["v", "job", "request_id", "status", "generated_at", "error"].includes(key));
    if (extra.length) return fail("invalid_result", `A rejection cannot include ${extra.join(", ")}. Send only v, job, request_id, status, generated_at and error.`);
    if (!obj(raw.error)) return fail("invalid_result", "A rejection needs error.code and error.detail.");
    const errorExtra = Object.keys(raw.error).filter((key) => key !== "code" && key !== "detail");
    if (errorExtra.length) return fail("invalid_result", `error cannot include ${errorExtra.join(", ")}. Send only code and detail.`);
    const code = typeof raw.error.code === "string" ? raw.error.code.trim() : "";
    const detail = typeof raw.error.detail === "string" ? raw.error.detail.trim() : "";
    if (!code || !detail) return fail("invalid_result", "A rejection needs error.code and error.detail.");
    if (detail.length > LIMITS.detail) return fail("invalid_result", "error.detail is longer than 500 characters. Shorten it and send the rejection again.");
    return fail(code, detail);
  }
  if (raw.status !== "ok") return fail("invalid_result", "Status must be ok or rejected.");
  const passages = input.passages;

  if (input.purpose === "topic_suggestions") {
    const topics = Array.isArray(raw.topics) ? raw.topics : null;
    const expect = input.count;
    if (!topics || topics.length !== expect) return fail("invalid_result", `Topic suggestions must contain exactly ${expect} topics.`);
    const parsed: TopicSuggestion[] = [];
    const argumentsSeen = new Set((input.avoidArguments || []).map(questionKey).filter(Boolean));
    for (const topic of topics) {
      if (!obj(topic) || !text(topic.title) || !text(topic.why)) return fail("invalid_result", "Each topic needs a title and a why.");
      if (topic.title.length > LIMITS.topicTitle || topic.why.length > LIMITS.topicWhy) return fail("invalid_result", "A topic title or why is too long.");
      const suggestion: TopicSuggestion = { title: topic.title.trim(), why: topic.why.trim() };
      if (["central_idea", "reader_change", "unique_perspective", "basis", "evidence_ids"].some(key => Object.hasOwn(topic, key))) {
        for (const key of ["central_idea", "reader_change", "unique_perspective"] as const) {
          const value = topic[key];
          if (!text(value) || value.length > LIMITS.topicWhy) return fail("invalid_result", `Each detailed topic needs a short ${key}.`);
          suggestion[key] = value.trim();
        }
        const key = questionKey(suggestion.central_idea!);
        if (!key || argumentsSeen.has(key)) return fail("invalid_result", "A suggested central idea repeats an argument already explored or returned in this batch.");
        argumentsSeen.add(key);
        const ids = topic.evidence_ids === undefined ? [] : strings(topic.evidence_ids, 6, 200);
        if (!ids || new Set(ids).size !== ids.length) return fail("invalid_result", "Topic evidence IDs must be distinct and limited to six.");
        const evidence: TopicEvidence[] = [];
        for (const id of ids) {
          const item = input.topicEvidence?.get(id);
          if (!item) return fail("invalid_result", "A topic cites evidence that was not supplied in this request.");
          evidence.push(item);
        }
        if (topic.basis !== undefined) {
          if (!TOPIC_BASES.includes(topic.basis as TopicBasis)) return fail("invalid_result", "Unknown topic recommendation basis.");
          suggestion.basis = topic.basis as TopicBasis;
          if ((suggestion.basis === "demand_led" && !evidence.some(row => row.kind === "trend" && row.current)) ||
              (suggestion.basis === "audience_led" && !evidence.some(row => row.kind === "audience")) ||
              (suggestion.basis === "project_led" && !evidence.some(row => row.kind === "project")))
            return fail("invalid_result", "The recommendation basis needs matching evidence from this request.");
        }
        suggestion.evidence = evidence;
      }
      parsed.push(suggestion);
    }
    if (new Set(parsed.map((topic) => questionKey(topic.title))).size !== parsed.length) return fail("invalid_result", "Topic titles must be distinct.");
    return { ok: true, kind: "topics", topics: parsed };
  }

  if (input.purpose === "interview_questions") {
    const questions = Array.isArray(raw.questions) ? raw.questions : null;
    if (!questions || questions.length < 1 || questions.length > input.count) return fail("too_many_questions", `Return at most ${input.count} question${input.count === 1 ? "" : "s"}, and at least one.`);
    const asked = new Set(input.asked.map(questionKey));
    const next: string[] = [];
    const seen = new Set<string>();
    for (const question of questions) {
      if (!obj(question) || !text(question.text) || question.text.length > LIMITS.question) return fail("invalid_result", "Each question needs short text.");
      const body = question.text.trim();
      const key = questionKey(body);
      if (!key) return fail("invalid_result", "A question needs words, not only punctuation.");
      if (asked.has(key) || seen.has(key)) return fail("repeated_question", "A question repeats one that was already asked.");
      seen.add(key);
      next.push(body);
    }
    return { ok: true, kind: "questions", questions: next };
  }

  if (input.purpose === "article_synthesis") {
    const titles = strings(raw.title_options, LIMITS.titleOptions, LIMITS.topicTitle);
    const outline = strings(raw.outline, LIMITS.outlineItems, 400);
    const emerging = strings(raw.emerging_arguments, LIMITS.listItems, 400);
    const examples = strings(raw.personal_examples, LIMITS.listItems, 400);
    const unresolved = strings(raw.unresolved_questions, LIMITS.listItems, 400);
    const gaps = strings(raw.gaps, LIMITS.listItems, 400);
    const used = strings(raw.knowledge_used, 24, 80) ?? (Array.isArray(raw.knowledge_used) && raw.knowledge_used.length === 0 ? [] : null);
    if (!text(raw.central_argument) || !text(raw.reader_problem) || !titles || titles.length < 2 || !outline || outline.length < 2 || !emerging || !examples || !unresolved || !gaps || !used) {
      return fail("invalid_result", "Synthesis needs a central argument, reader problem, at least two titles, an outline, and the list fields.");
    }
    if (raw.central_argument.length > 2000 || raw.reader_problem.length > 1000) return fail("invalid_result", "The central argument or reader problem is too long.");
    const allowed = new Set(passages.map((passage) => passage.id));
    if (used.some((id) => !allowed.has(id))) return fail("invalid_result", "knowledge_used names a source that was not in the brief.");
    return {
      ok: true, kind: "synthesis", synthesis: {
        central_argument: raw.central_argument.trim(), title_options: titles, reader_problem: raw.reader_problem.trim(),
        outline, emerging_arguments: emerging, personal_examples: examples, unresolved_questions: unresolved, gaps, knowledge_used: used,
      },
    };
  }

  if (input.purpose === "project_synthesis") {
    const themes = looseText(raw.recurring_themes, 12, 400);
    const original = looseText(raw.original_arguments, 12, 400);
    const repeated = looseText(raw.repeated_material, 12, 400);
    const contradictions = looseText(raw.contradictions, 12, 400);
    const missing = looseText(raw.missing_knowledge, 12, 400);
    const assets = looseText(raw.potential_assets, 8, 400);
    const levels = ["early", "forming", "ready_to_review", "asset_possible"];
    const readiness = obj(raw.readiness) && levels.includes(String(raw.readiness.level)) && text(raw.readiness.note) && raw.readiness.note.length <= 800
      ? { level: String(raw.readiness.level) as ProjectSynthesis["readiness"]["level"], note: raw.readiness.note.trim() }
      : null;
    const related = Array.isArray(raw.related_articles) ? raw.related_articles : null;
    const pairs: { ids: number[]; how: string }[] = [];
    if (!themes || !original || !repeated || !contradictions || !missing || !assets || !readiness || !related || related.length > 12) {
      return fail("invalid_result", "Project synthesis needs the review lists and a readiness note.");
    }
    for (const item of related) {
      const allowedArticles = new Set(input.articleIds || []);
      if (!obj(item) || !text(item.how) || !Array.isArray(item.ids) || item.ids.some((id) => !Number.isSafeInteger(Number(id)) || Number(id) <= 0)) return fail("invalid_result", "Each related group needs article ids and a how.");
      const ids = item.ids.map(Number);
      const unknown = ids.filter((id) => !allowedArticles.has(id));
      if (input.articleIds && unknown.length) return fail("invalid_result", `related_articles cites ${unknown.join(", ")}, which is not an article in this brief.`);
      pairs.push({ ids, how: item.how.trim() });
    }
    const topics = Array.isArray(raw.next_topics) ? raw.next_topics : null;
    if (!topics || topics.length > 6) return fail("invalid_result", "next_topics must be a short list.");
    const next: { title: string; why: string }[] = [];
    for (const topic of topics) {
      if (!obj(topic) || !text(topic.title) || !text(topic.why)) return fail("invalid_result", "Each next topic needs a title and a why.");
      next.push({ title: topic.title.trim(), why: topic.why.trim() });
    }
    return { ok: true, kind: "project_synthesis", synthesis: { recurring_themes: themes, original_arguments: original, related_articles: pairs, repeated_material: repeated, contradictions, missing_knowledge: missing, potential_assets: assets, next_topics: next, readiness } };
  }

  if (input.purpose === "post_rewrite") {
    const post = obj(raw.post) ? raw.post : null;
    if (!post || !text(post.angle) || !text(post.text)) return fail("invalid_result", "A rewrite needs an angle and the new post.");
    if (post.angle.length > 200 || post.text.length > LIMITS.rewrite) return fail("invalid_result", "The angle or the new post is too long.");
    return { ok: true, kind: "post_rewrite", angle: post.angle.trim(), text: post.text.trim() };
  }

  if (input.purpose === "article_draft" || input.purpose === "article_revision") {
    const refs = asRefs(raw.refs);
    const claims = asClaims(raw.claims);
    if (!refs || !claims) return fail("invalid_result", "refs and claims must be arrays when present.");
    const body = input.purpose === "article_draft" ? raw.body : raw.body;
    if (!text(body) || body.length > LIMITS.body) return fail("invalid_result", "The article body is missing or too long.");
    const issue = citationIssues(body, refs, claims, passages);
    if (issue) return fail("attribution", issue);
    if (input.purpose === "article_draft") {
      const title = text(raw.title) ? raw.title.trim() : "";
      if (!title || title.length > LIMITS.topicTitle) return fail("invalid_result", "The draft needs a title.");
      return { ok: true, kind: "draft", title, body, refs, claims };
    }
    if (typeof raw.note === "string" && raw.note.length > LIMITS.note) return fail("invalid_result", "The revision note is longer than 500 characters. Shorten it.");
    const note = typeof raw.note === "string" ? raw.note : "";
    return { ok: true, kind: "revision", body, note, refs, claims };
  }

  const cuesIn = Array.isArray(raw.cues) ? raw.cues : null;
  const postsIn = Array.isArray(raw.posts) ? raw.posts : null;
  if (!text(raw.script) || raw.script.length > LIMITS.script || !text(raw.x_caption) || raw.x_caption.length > LIMITS.caption || !cuesIn || !postsIn) {
    return fail("invalid_result", "Supporting content needs a script, an X caption, cues and posts.");
  }
  const count = words(raw.script);
  if (count < LIMITS.scriptWordsMin || count > LIMITS.scriptWordsMax) return fail("script_length", `The speaking script must be about 30–60 seconds (${LIMITS.scriptWordsMin}–${LIMITS.scriptWordsMax} words).`);
  if (cuesIn.length > 8 || postsIn.length < 1 || postsIn.length > 2) return fail("invalid_result", "Send 1 or 2 posts and at most 8 cues.");
  const cues: { at: string; show: string }[] = [];
  for (const cue of cuesIn) {
    if (!obj(cue) || !text(cue.at) || !text(cue.show) || cue.at.length > LIMITS.cue || cue.show.length > LIMITS.cue) return fail("invalid_result", "Each cue needs at and show.");
    cues.push({ at: cue.at.trim(), show: cue.show.trim() });
  }
  const posts: { angle: string; text: string }[] = [];
  for (const post of postsIn) {
    if (!obj(post) || !text(post.angle) || !text(post.text) || post.text.length > LIMITS.post || post.angle.length > 200) return fail("invalid_result", "Each supporting post needs an angle and text.");
    posts.push({ angle: post.angle.trim(), text: post.text.trim() });
  }
  if (new Set(posts.map((post) => post.angle.toLowerCase())).size !== posts.length) return fail("invalid_result", "Supporting posts need different angles.");
  const supportRefs = asRefs(raw.refs);
  const supportClaims = asClaims(raw.claims);
  if (!supportRefs || !supportClaims) return fail("invalid_result", "refs and claims must be arrays when present.");
  const visible = [raw.script, raw.x_caption, ...posts.map((post) => post.text)].join("\n\n");
  const issue = citationIssues(visible, supportRefs, supportClaims, passages);
  if (issue) return fail("attribution", issue);
  const knowledge = optionalKnowledge(raw);
  return { ok: true, kind: "support", script: raw.script.trim(), cues, caption: raw.x_caption.trim(), posts, ...(knowledge ? { knowledge } : {}) };
}

function looseText(value: unknown, max: number, itemMax: number): string[] | null {
  if (!Array.isArray(value) || value.length > max || value.some((item) => typeof item !== "string" || item.length > itemMax)) return null;
  return value.map((item) => item.trim()).filter(Boolean);
}

function optionalKnowledge(raw: Record<string, unknown>): KnowledgeExtract | undefined {
  if (!obj(raw.article_knowledge)) return;
  const item = raw.article_knowledge;
  const list = (value: unknown) => Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).map((entry) => entry.trim()).slice(0, 12) : [];
  return {
    central_argument: typeof item.central_argument === "string" ? item.central_argument.trim() : "",
    reader_problem: typeof item.reader_problem === "string" ? item.reader_problem.trim() : "",
    key_insights: list(item.key_insights),
    personal_experiences: list(item.personal_experiences),
    practical_implications: list(item.practical_implications),
  };
}
