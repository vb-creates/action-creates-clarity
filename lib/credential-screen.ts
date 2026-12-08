export const REDACTED_CREDENTIAL = "[REDACTED-CREDENTIAL]";
export const CREDENTIAL_BRIEF_BLOCKED = "ACC blocked potential credential material in this writing brief. Remove it from the selected material before trying again. Nothing was sent.";

const credentialToken = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:ghp_|gho_|github_pat_)[A-Za-z0-9_]+|xox[abpr]-[A-Za-z0-9-]+|AKIA[0-9A-Z]{16}|Bearer[ \t]+[A-Za-z0-9._-]{20,})\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/u;
const credentialHeading = /^\s*(?:#{1,6}\s*)?(?:[-*]\s+)?(?:\*\*|__)?(?:API[ -]?keys?|credentials?|passwords?|secrets?)(?:\*\*|__)?\s*(?::|$)/imu;

export function containsSecret(text: string): boolean {
  return credentialToken.test(text) || credentialHeading.test(text);
}

// Inspect unescaped string leaves as well as serialized JSON. A heading after
// a JSON-escaped newline remains a sensitive heading.
export function hasCredentialMaterial(value: unknown): boolean {
  if (typeof value === "string") return value === REDACTED_CREDENTIAL || containsSecret(value);
  return Boolean(value && typeof value === "object" && Object.values(value).some(hasCredentialMaterial));
}
