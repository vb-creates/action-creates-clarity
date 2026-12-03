import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const MASTER_STUDY_CONTRACT = "acc.study.writer.v4";

export function masterStudyContract() {
  const instructions = readFileSync(join(process.cwd(), "docs", "study-master-content-contract.md"), "utf8")
    .replace(/\r\n/g, "\n");
  return { id: MASTER_STUDY_CONTRACT, sha256: createHash("sha256").update(instructions).digest("hex"), instructions };
}

export const MASTER_STUDY_EVIDENCE_BYTES = 16_000;
export const MASTER_STUDY_BRIEF_BYTES = 51_000;

export const MASTER_FORMAT_SHAPE: Record<string,string> = {
  short_post:"One concise standalone post with one main point. Observe any known publishing limit for this request.",
  long_post:"One developed standalone post.",
  thread:"Separate connected posts with blank lines and number them in order.",
  article:"Use these Markdown ## sections in order: Title options (at least two), Central argument, Article body, Cover concept. Use ### for developed sections inside Article body.",
  video_script:"Use these Markdown ## sections in order: Hook, Spoken script, Shot list, Suggested visuals, Accompanying post. Include spoken dialogue and scene directions for the proposed recording.",
  image_post:"Return the existing text-card caption, headline and body fields. Keep the caption separate from the card.",
};
