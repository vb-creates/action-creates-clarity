// Print V4.2 prose-relist counts for a draft file and an anchor file.
// Counts only. No draft text, no anchor text, no network, no writes.
//
//   node scripts/run.js tsx scripts/score-v42-relist.ts --draft draft.txt --anchor anchor.txt
import fs from "node:fs";
import { anchorListItems, proseRelistFires, scoreProseRelist } from "../lib/study-v42-quality";

function flag(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] || "" : "";
}

const draftPath = flag("--draft");
const anchorPath = flag("--anchor");
if (!draftPath || !anchorPath) {
  console.error("Pass --draft <file> and --anchor <file>.");
  process.exit(1);
}
if (!fs.existsSync(draftPath) || !fs.existsSync(anchorPath)) {
  console.error("Draft or anchor file was not found.");
  process.exit(1);
}
const items = anchorListItems(fs.readFileSync(anchorPath, "utf8"));
const score = scoreProseRelist(fs.readFileSync(draftPath, "utf8"), items, []);
const lines = [
  ["sentences", score.sentences],
  ["anchorMapped", score.anchorMapped],
  ["fresh", score.fresh],
  ["longestRun", score.longestRun],
  ["orderedMapped", score.orderedMapped],
  ["paraphraseShare", score.paraphraseShare.toFixed(2)],
  ["extendedShare", score.extendedShare.toFixed(2)],
  ["skeletonMirrors", score.skeletonMirrors ? 1 : 0],
  ["fires", proseRelistFires(score, items.length) ? 1 : 0],
];
for (const [key, value] of lines) console.log(key + " " + value);
