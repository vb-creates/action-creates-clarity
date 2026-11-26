import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// These checks describe two founder benchmarks only. They are deliberately
// outside the runtime validator. The production writer can use other forms.
export function imperativeRun(sample) {
  const blocks=sample.trim().split(/\n\s*\n/);
  if (blocks.length!==2 || blocks[1].split("\n").length!==1) return false;
  const steps=blocks[0].split("\n").map(line=>line.trim().toLowerCase());
  const verb=steps[0].split(" ")[0];
  return ["write","ask","test","listen","trace","name","read","observe"].includes(verb) &&
    steps.length>=3 && new Set(steps).size===steps.length &&
    steps.every(line=>line.startsWith(verb+" ")) && !/https?:\/\/|\bsubscribe\b/i.test(sample);
}
export function inlineCopy(card) {
  return !card.card_body.includes("\n") && !card.card_body.trim().toLowerCase().startsWith(card.card_headline.trim().toLowerCase());
}
assert(imperativeRun("Ask about the constraint.\nAsk about the alternatives.\nAsk about the next decision.\n\nThe answers guide the experiment."));
assert(!imperativeRun("Yesterday I asked.\nYesterday I listened.\nYesterday I decided.\n\nThe notes are saved."));
assert(!imperativeRun("1. Ask about the decision.\n\n2. Subscribe here."));
assert(inlineCopy({card_headline:"Start here.",card_body:"Develop the observation."}));
assert(!inlineCopy({card_headline:"Start here.",card_body:"First paragraph.\n\nSecond paragraph."}));
if (process.env.ACC_PRIVATE_BENCHMARKS) {
  const b=JSON.parse(readFileSync(process.env.ACC_PRIVATE_BENCHMARKS,"utf8"));
  assert(imperativeRun(b.approvedDan));assert(!imperativeRun(b.rejectedDan));
  assert(inlineCopy(b.approvedTim));assert(!inlineCopy(b.rejectedTim));
  console.log("Both private approved examples and both stored rejected deliveries passed their expected benchmark checks.");
}
