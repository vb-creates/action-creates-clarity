import { createHash } from "node:crypto";
import { hasCredentialMaterial } from "./credential-screen";
import type { DB } from "./db";
import { getSetting } from "./sql";

// An owner's explicit confirmation can authorize an excerpt of an otherwise
// external Notion page. The surrounding page retains its original source role.
export const FOUNDER_EXPERIENCE_SETTING = "founder_experience_excerpts_v1";
export const FOUNDER_EXPERIENCE_ROLE = "documented founder experience";

export function confirmedFounderExcerpt(db: DB, id: string, body: string): string | undefined {
  try {
    const item: unknown=JSON.parse(getSetting(db,FOUNDER_EXPERIENCE_SETTING) || "{}")[id];
    if (!item || typeof item!=="object") return;
    const {offset,length,sha256}=item as Record<string,unknown>;
    if (typeof offset!=="number" || !Number.isSafeInteger(offset) || offset<0 ||
        typeof length!=="number" || !Number.isSafeInteger(length) || length<1 || length>3_000 ||
        typeof sha256!=="string" || !/^[a-f\d]{64}$/u.test(sha256)) return;
    const excerpt=body.replace(/\r\n/g,"\n").slice(offset,offset+length);
    if (!excerpt.trim() || hasCredentialMaterial(excerpt)) return;
    if (createHash("sha256").update(excerpt,"utf8").digest("hex")===sha256) return excerpt;
  } catch {
    // Malformed or stale confirmation never grants a source additional rights.
  }
}
