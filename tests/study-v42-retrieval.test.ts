import test from "node:test";
import assert from "node:assert/strict";
import { selectMasterStudyKnowledge } from "../lib/study-master-retrieval";

const subject = "trust fades when attention is ignored";

function embed(texts: string[], queries: string[]) {
  const blob = queries.join("\n").toLowerCase();
  return texts.map(text => {
    if (text.includes("CREDIBILITY-PASSAGE")) return blob.includes("credibility") ? 0.91 : 0.22;
    if (text.includes("EQUAL-FOUNDER") || text.includes("EQUAL-EXTERNAL")) return 0.84;
    if (text.includes("WEAK-SCORE")) return 0.44;
    return 0.08;
  });
}

const candidates = [
  {id: "notion:market", body: "EQUAL-EXTERNAL A market note about trust and attention.", role: "external knowledge"},
  {id: "notion:credibility", body: "CREDIBILITY-PASSAGE Readers build credibility when they feel noticed during a long absence.", role: "external knowledge"},
  {id: "journal:4", label: "Journal", body: "EQUAL-FOUNDER A journal note about trust and attention."},
  {id: "notion:weak", body: "WEAK-SCORE A distant note about telescopes.", role: "external knowledge"},
  {id: "notion:noise", body: "Unrelated pottery and kiln temperatures.", role: "external knowledge"},
];

test("multi-query recall adds a trust passage the single-query path excluded", async () => {
  const single = await selectMasterStudyKnowledge(candidates, subject, "", undefined, async (texts, queries) => embed(texts, queries));
  assert.ok(single && !("tooLarge" in single));
  assert.equal(single.selection.sent.includes("notion:credibility"), false);
  const multi = await selectMasterStudyKnowledge(candidates, subject, "", undefined, async (texts, queries) => embed(texts, queries), 12_000, "hybrid", {revision: "v4.2"});
  assert.ok(multi && !("tooLarge" in multi));
  assert.equal(multi.selection.sent.includes("notion:credibility"), true);
  assert.ok(multi.selection.sent.indexOf("journal:4") < multi.selection.sent.indexOf("notion:market"));
  assert.equal(multi.selection.retrieval?.queries, 4);
  assert.equal(multi.selection.retrieval?.threshold, 0.81);
  assert.deepEqual(multi.selection.retrieval?.top_scores, [0.91, 0.84, 0.84, 0.44, 0.08]);
  assert.ok(multi.selection.excluded.below_threshold?.includes("notion:weak"));
  assert.ok(multi.selection.excluded.not_relevant?.includes("notion:noise"));
  assert.equal(JSON.stringify(multi.selection.retrieval).includes("credibility"), false);
});

test("practical ideas receive no external source and emotional ideas receive at most one that develops the point", async () => {
  const practical = await selectMasterStudyKnowledge(candidates, subject, "", undefined, async (texts, queries) => embed(texts, queries), 12_000, "hybrid", {revision: "v4.2", ideaType: "practical"});
  assert.ok(practical && !("tooLarge" in practical));
  assert.equal(practical.selection.sent.filter(id => id.startsWith("notion:")).length, 0);
  assert.equal(practical.selection.sent.includes("journal:4"), true);
  const emotional = await selectMasterStudyKnowledge(candidates, subject, "", undefined, async (texts, queries) => embed(texts, queries), 12_000, "hybrid", {revision: "v4.2", ideaType: "emotional"});
  assert.ok(emotional && !("tooLarge" in emotional));
  assert.ok(emotional.selection.sent.filter(id => id.startsWith("notion:")).length <= 1);
  assert.equal(emotional.selection.sent.includes("journal:4"), true);
});
