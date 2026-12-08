// Builds acc.study.writer.v4.2 canonical instructions from the registered v4.1 bytes (never edits v4.1).
// Each replacement must match exactly once. Prints bytes + sha256 and writes v42.instructions.txt + v42.manifest.json.
import fs from "node:fs"; import crypto from "node:crypto";
const SRC = new URL("../docs/study-master-content-contract-v4.1.md", import.meta.url);
const OUT = new URL("../docs/study-master-content-contract-v4.2.md", import.meta.url);
const src = fs.readFileSync(SRC, "utf8");
const sha = s => crypto.createHash("sha256").update(s).digest("hex");
if (sha(src) !== "10ff5f258fe0d71452b18821758afcb036d6a462356e399fc6ece858915e3e07") throw Error("v4.1 source bytes changed");
const edits = [
  ["Do not merely rewrite the creator's content using different words.\n",
   "Do not merely rewrite the creator's content using different words.\n\nDo not paraphrase the subject or my original post either. Develop it: ask the questions it raises, shift the perspective, draw a distinction or show an implication from my knowledge. A restated subject is not a new perspective.\n\nWhen two or three of my delivered sources genuinely develop the same idea, connect them. Their connection is the original contribution. Never manufacture a connection.\n"],
  ["In the original format, preserve the creator's essential rhetorical moves and their progression.",
   "Choose among the fitting patterns in `pattern_candidates`. My own winning posts come first, up to three, because they are proven with my audience. Each founder candidate has `fit` (why that structure fits this `idea_type`), `reach_vs_usual` (its multiple) and `outlier` (true when that multiple is above the cap). Choose the one that best serves this idea. Do not take rank 1 only because it is first or because its multiple is the largest. Do not choose an outlier on reach alone when another fitting candidate is within the usual range. A reflective, emotional or observational idea takes a question series, perspective-shift, contrast or observation structure, never a product pitch, offer stack or \"You get:\" list. When a question series is offered, prefer it when a stacked series of concrete questions serves the idea. Use a creator pattern only when no founder pattern fits, and explain why in `pattern_ref.override_reason`. Record the chosen id and why it serves this idea better than the other offered patterns in `pattern_ref.why`. The hook comes from the chosen pattern's proven opening move, rewritten for this idea.\n\nIn the original format, preserve the chosen pattern's essential rhetorical moves and their progression; `moves[].creator_line` quotes the chosen pattern's text."],
  ["10. The final result is something I would genuinely want to publish.\n",
   "10. The final result is something I would genuinely want to publish.\n11. The opening is a new hook. It does not restate the subject or my original post.\n12. The closing line moves the thought forward. It does not repeat the opening or the subject.\n13. There are no generic bullets: no list whose items only repeat the subject, no \"You get:\" lead-in, and no list at all for a reflective, emotional or observational idea unless the chosen pattern is itself a list.\n14. Every story, number and result comes from a delivered founder source. Nothing is invented.\n15. Any delivered source dropped from the draft was dropped because it does not connect, not to keep the post artificially narrow.\n"],
  ["- The creator's underlying idea.\n",
   "- The creator's underlying idea.\n- The pattern chosen from `pattern_candidates` (its id), and why that pattern serves this idea better than the other offered patterns.\n"],
  ["- The selected example determines the idea and pattern; authorized knowledge develops the substance.",
   "- The subject or anchor post determines the idea; the chosen pattern candidate determines the structure; authorized knowledge develops the substance."],
  ["A short post makes one point concisely;",
   "A short post makes one point concisely, and two or three connected sources may develop that one point; never drop a connected source only to keep the post narrow;"],
  ["- Review the draft in the same generation.",
   "- Return `pattern_ref:{id,origin,structure_type,idea_type,why,override_reason?}` naming the chosen `pattern_candidates` entry and echoing `idea_type`.\n- Review the draft in the same generation."],
  ["12. The closing line moves the thought forward. It does not repeat the opening or the subject.\n",
   "12. The closing line moves the one point forward. It does not repeat the opening or the subject, and it does not introduce a second idea.\n"],
  ["A short post makes one point concisely, and two or three connected sources may develop that one point; never drop a connected source only to keep the post narrow; a long post develops its reasoning or implications.",
   "A short post makes one point concisely, and two or three connected sources may develop that one point; never drop a connected source only to keep the post narrow; a long post develops its reasoning or implications. For a short post or a long post, use plain words instead of stiff phrasing. When the chosen pattern is a question series, stack three or four sharp, concrete questions rather than one abstract question. A benchmark shape is: how many people would notice if you stopped publishing for a month? how many would actively seek out your work? how many would recommend your work to a friend? The closing line moves that one point forward and does not introduce a second idea. The draft must add a new perspective beyond the anchor post, as in seeing that the batches are a decision made in advance rather than another copy of the list. Do not re-list the anchor post or lightly reword it. Middle sections must not turn into generic advice. For a reflective, emotional or observational idea, use at most one external source, and only when it directly develops that one point. For a practical or story idea, do not use an external source. A saved creator page or a transcript without speaker labels is external knowledge, never the founder's own thinking."],
];
let out = src;
for (const [from, to] of edits) {
  const n = out.split(from).length - 1;
  if (n !== 1) throw Error("anchor matched " + n + " times: " + from.slice(0, 60));
  out = out.replace(from, to);
}
out = out.replace(/\n*$/u, "\n");
fs.writeFileSync(OUT, out);
fs.writeFileSync(new URL("./v42.instructions.txt", import.meta.url), out);
const manifest = { id: "acc.study.writer.v4.2", based_on: { id: "acc.study.writer.v4.1", sha256: sha(src), bytes: Buffer.byteLength(src) },
  bytes: Buffer.byteLength(out), sha256: sha(out), line_endings: "LF", final_newline: true, built_at: new Date().toISOString(), edits: edits.length };
fs.writeFileSync(new URL("./v42.manifest.json", import.meta.url), JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(manifest));
