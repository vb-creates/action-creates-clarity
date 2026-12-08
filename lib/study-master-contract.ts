import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const PATTERN_FIRST_STUDY_CONTRACT = "acc.study.writer.v4.1";
export const PATTERN_FIT_STUDY_CONTRACT = "acc.study.writer.v4.2";
type MasterStudyContractId = "acc.study.writer.v4" | typeof PATTERN_FIRST_STUDY_CONTRACT | typeof PATTERN_FIT_STUDY_CONTRACT;
export function masterContractId(env: Partial<NodeJS.ProcessEnv> = process.env): MasterStudyContractId {
  return env.STUDY_WRITE_V42 === "1" ? PATTERN_FIT_STUDY_CONTRACT : PATTERN_FIRST_STUDY_CONTRACT;
}
export const MASTER_STUDY_CONTRACT: MasterStudyContractId = masterContractId();

export function isMasterStudyContract(id?: string) {
  return id === "acc.study.writer.v4" || id === PATTERN_FIRST_STUDY_CONTRACT || id === PATTERN_FIT_STUDY_CONTRACT;
}

export function masterStudyContract(id: MasterStudyContractId = masterContractId()) {
  const file = id === PATTERN_FIT_STUDY_CONTRACT ? "study-master-content-contract-v4.2.md"
    : id === PATTERN_FIRST_STUDY_CONTRACT ? "study-master-content-contract-v4.1.md"
    : "study-master-content-contract.md";
  const instructions = readFileSync(join(process.cwd(), "docs", file), "utf8")
    .replace(/\r\n/g, "\n");
  return { id, sha256: createHash("sha256").update(instructions).digest("hex"), instructions };
}

export const MASTER_STUDY_EVIDENCE_BYTES = 16_000;
// Reserve the longer V4.1 instructions inside the existing ceiling without
// displacing founder feedback at the end of a tightly packed private brief.
export const PATTERN_FIRST_STUDY_EVIDENCE_BYTES = 14_500;
export const V42_STUDY_EVIDENCE_BYTES = 12_000;
export const MASTER_STUDY_BRIEF_BYTES = 51_000;
export const V42_SHORT_POST = "One concise standalone post with one main point. Two or three connected sources may develop that point. Observe any known publishing limit for this request.";

export const MASTER_FORMAT_SHAPE: Record<string,string> = {
  short_post:"One concise standalone post with one main point. Observe any known publishing limit for this request.",
  long_post:"One developed standalone post.",
  thread:"Separate connected posts with blank lines and number them in order.",
  article:"Use these Markdown ## sections in order: Title options (at least two), Central argument, Article body, Cover concept. Use ### for developed sections inside Article body.",
  video_script:"Use these Markdown ## sections in order: Hook, Spoken script, Shot list, Suggested visuals, Accompanying post. Include spoken dialogue and scene directions for the proposed recording.",
  image_post:"Return the existing text-card caption, headline and body fields. Keep the caption separate from the card.",
};

export function masterFormatShape(id: MasterStudyContractId = masterContractId()): Record<string,string> {
  return id === PATTERN_FIT_STUDY_CONTRACT ? {...MASTER_FORMAT_SHAPE, short_post: V42_SHORT_POST} : MASTER_FORMAT_SHAPE;
}
