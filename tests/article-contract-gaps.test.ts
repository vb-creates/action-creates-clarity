import assert from "node:assert/strict";
import test from "node:test";
import { parseArticleDelivery, type Passage } from "../lib/article-contract";

const id = "00000000-0000-4000-8000-000000000105";
const note: Passage = { id: "note:4", label: "Pasted note", role: "external knowledge", url: "", text: "A weekly review can stay short." };
const base = { v: 1, job: "article_draft", request_id: id, status: "ok", generated_at: "2026-11-29T04:40:00.000Z", title: "Three lines", body: "The draft stays short.", refs: [] as unknown[], claims: [] as unknown[] };

function draft(raw: Record<string, unknown>, passages: Passage[] = [note]) {
  return parseArticleDelivery({ purpose: "article_draft", requestId: id, count: 0, raw, asked: [], passages });
}

test("a pasted note cannot support a fact or a claim use", () => {
  const claim = draft({ ...base, refs: [{ id: "note:4", label: "Pasted note", use: "claim" }], claims: [] });
  assert.equal(claim.ok, false);
  if (!claim.ok) assert.match(claim.detail, /note:4/);
  const fact = draft({
    ...base,
    refs: [{ id: "note:4", label: "Pasted note", use: "background" }],
    claims: [{ text: "He finished the review.", type: "fact", by: ["note:4"] }],
  });
  assert.equal(fact.ok, false);
  if (!fact.ok) assert.match(fact.detail, /framing/);
  const framing = draft({
    ...base,
    refs: [{ id: "note:4", label: "Pasted note", use: "background" }],
    claims: [{ text: "A review can stay short.", type: "framing", by: ["note:4"] }],
  });
  assert.equal(framing.ok, true);
});

test("over-limit rejection text and extra rejection fields are rejected", () => {
  const long = "x".repeat(501);
  const detail = parseArticleDelivery({
    purpose: "interview_questions", requestId: id, count: 1, asked: [], passages: [],
    raw: { v: 1, job: "interview_questions", request_id: id, status: "rejected", generated_at: "2026-11-29T04:40:00.000Z", error: { code: "usage_limit", detail: long } },
  });
  assert.equal(detail.ok, false);
  if (!detail.ok) {
    assert.equal(detail.usageLimit, false);
    assert.match(detail.detail, /500/);
    assert.equal(detail.detail.includes(long), false);
  }
  const extra = parseArticleDelivery({
    purpose: "interview_questions", requestId: id, count: 1, asked: [], passages: [],
    raw: { v: 1, job: "interview_questions", request_id: id, status: "rejected", generated_at: "2026-11-29T04:40:00.000Z", error: { code: "unsupported", detail: "Not enough evidence." }, sample: "leftover" },
  });
  assert.equal(extra.ok, false);
  if (!extra.ok) assert.match(extra.detail, /sample/);
  const note = "n".repeat(501);
  const revision = parseArticleDelivery({
    purpose: "article_revision", requestId: id, count: 0, asked: [], passages: [],
    raw: { v: 1, job: "article_revision", request_id: id, status: "ok", generated_at: "2026-11-29T04:40:00.000Z", body: "A full revised article.", note, refs: [], claims: [] },
  });
  assert.equal(revision.ok, false);
  if (!revision.ok) assert.match(revision.detail, /500/);
});

test("project synthesis can cite only articles from the brief, and a reworded question is a repeat", () => {
  const raw = {
    v: 1, job: "project_synthesis", request_id: id, status: "ok", generated_at: "2026-11-29T05:00:00.000Z",
    recurring_themes: ["A short review."], original_arguments: [], related_articles: [{ ids: [1, 9], how: "Both stop the rewrite." }],
    repeated_material: [], contradictions: [], missing_knowledge: [], potential_assets: [], next_topics: [],
    readiness: { level: "forming", note: "Early for a guide." },
  };
  const bad = parseArticleDelivery({ purpose: "project_synthesis", requestId: id, count: 0, raw, asked: [], passages: [], articleIds: [1] });
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.match(bad.detail, /9/);
  const good = parseArticleDelivery({ purpose: "project_synthesis", requestId: id, count: 0, raw: { ...raw, related_articles: [{ ids: [1], how: "Only the first article." }] }, asked: [], passages: [], articleIds: [1] });
  assert.equal(good.ok, true);
  const repeat = parseArticleDelivery({
    purpose: "interview_questions", requestId: id, count: 1, passages: [], articleIds: [],
    asked: ["What changed?"],
    raw: { v: 1, job: "interview_questions", request_id: id, status: "ok", generated_at: "2026-11-29T04:40:00.000Z", questions: [{ text: "what changed!" }] },
  });
  assert.equal(repeat.ok, false);
  if (!repeat.ok) assert.equal(repeat.code, "repeated_question");
});
