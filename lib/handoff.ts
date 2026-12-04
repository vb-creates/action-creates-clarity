import type { DB } from "./db";
import { markReplied } from "./engage";
import { confirmPosted } from "./posts";
import { all, get, getSetting, run, str } from "./sql";
import { assertCanCall, recordCall, xConnected } from "./xguard";

export type HandoffKind = "x_sign_in" | "notion" | "post" | "reply" | "follow";
export type CheckKind = "x_oauth" | "notion" | "x_post" | "none";

export type Handoff = {
  id: number;
  kind: HandoffKind;
  instruction: string;
  buttonLabel: string;
  openUrl: string;
  resumePath: string;
  checkKind: CheckKind;
  context: Record<string, string>;
  status: "pending" | "done";
  note: string;
};

export function createHandoff(
  db: DB,
  input: {
    kind: HandoffKind;
    instruction: string;
    buttonLabel: string;
    openUrl: string;
    resumePath: string;
    checkKind: CheckKind;
    context?: Record<string, string>;
  },
  now = new Date(),
): Handoff {
  const id = run(
    db,
    `INSERT INTO handoffs (kind, instruction, button_label, open_url, resume_path, check_kind, context, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?)`,
    [
      input.kind,
      input.instruction,
      input.buttonLabel,
      input.openUrl,
      input.resumePath,
      input.checkKind,
      JSON.stringify(input.context || {}),
      now.toISOString(),
    ],
  );
  return getHandoff(db, id)!;
}

export function listPending(db: DB): Handoff[] {
  return all(db, "SELECT * FROM handoffs WHERE status = 'pending' ORDER BY id ASC").map(fromRow);
}

export function getHandoff(db: DB, id: number): Handoff | null {
  const row = get(db, "SELECT * FROM handoffs WHERE id = ?", [id]);
  return row ? fromRow(row) : null;
}

export type FinishResult = { done: boolean; resumePath: string; message: string };

export async function finishHandoff(
  db: DB,
  id: number,
  options: { fetchImpl?: typeof fetch; now?: Date; env?: { ACC_NOTION_TOKEN?: string; ACC_X_BEARER_TOKEN?: string } } = {},
): Promise<FinishResult> {
  const handoff = getHandoff(db, id);
  if (!handoff) return { done: false, resumePath: "/", message: "That step is gone." };
  if (handoff.status === "done") return { done: true, resumePath: handoff.resumePath, message: "Already done." };
  const now = options.now ?? new Date();
  const check = await runCheck(db, handoff, options.fetchImpl ?? fetch, now, options.env);
  if (!check.done) {
    run(db, "UPDATE handoffs SET note = ? WHERE id = ?", [check.message, id]);
    return { done: false, resumePath: handoff.resumePath, message: check.message };
  }
  applySuccess(db, handoff, now);
  run(db, "UPDATE handoffs SET status = 'done', note = ? WHERE id = ?", [check.message, id]);
  return { done: true, resumePath: handoff.resumePath, message: check.message };
}

async function runCheck(
  db: DB,
  handoff: Handoff,
  fetchImpl: typeof fetch,
  now: Date,
  env?: { ACC_NOTION_TOKEN?: string; ACC_X_BEARER_TOKEN?: string },
): Promise<{ done: boolean; message: string }> {
  if (handoff.checkKind === "none") return { done: true, message: "Continuing." };
  if (handoff.checkKind === "x_oauth") {
    return xConnected(db)
      ? { done: true, message: "X is connected." }
      : { done: false, message: "X isn't connected yet." };
  }
  if (handoff.checkKind === "notion") {
    const token = env?.ACC_NOTION_TOKEN?.trim() || process.env.ACC_NOTION_TOKEN?.trim();
    return token ? { done: true, message: "Notion is connected." } : { done: false, message: "The Notion token isn't set yet." };
  }
  return checkPostOnX(db, handoff.context.text || "", fetchImpl, now, env);
}

export async function checkPostOnX(
  db: DB,
  text: string,
  fetchImpl: typeof fetch,
  now = new Date(),
  env?: { ACC_X_BEARER_TOKEN?: string },
): Promise<{ done: boolean; message: string }> {
  const token = getSetting(db, "x_access_token") || env?.ACC_X_BEARER_TOKEN?.trim() || process.env.ACC_X_BEARER_TOKEN?.trim() || "";
  const userId = getSetting(db, "x_user_id");
  if (!token || !userId) return { done: true, message: "I couldn't check X from here. Continuing from your word." };
  try {
    assertCanCall(db, "read", now);
  } catch {
    return { done: true, message: "The X cap is used up, so I couldn't check. Continuing from your word." };
  }
  recordCall(db, "read", now);
  const endpoint = new URL(`https://api.twitter.com/2/users/${userId}/tweets`);
  endpoint.searchParams.set("max_results", "10");
  endpoint.searchParams.set("tweet.fields", "text");
  const response = await fetchImpl(endpoint, { headers: { Authorization: `Bearer ${token}` } });
  const payload = (await response.json().catch(() => null)) as { data?: Array<{ text?: string }> } | null;
  if (!response.ok) return { done: true, message: "X didn't answer, so I couldn't check. Continuing from your word." };
  const needle = text.trim().slice(0, 40);
  const found = (payload?.data || []).some((tweet) => (tweet.text || "").includes(needle));
  return found
    ? { done: true, message: "Found it on X." }
    : { done: false, message: "That post isn't on X yet." };
}

function applySuccess(db: DB, handoff: Handoff, now: Date): void {
  if (handoff.kind === "post" && handoff.context.slotId) confirmPosted(db, Number(handoff.context.slotId), now);
  if (handoff.kind === "reply" && handoff.context.conversationId) {
    markReplied(db, Number(handoff.context.conversationId), handoff.context.text || "", now);
  }
  if (handoff.kind === "reply" && handoff.context.inboxId) {
    run(db, "UPDATE inbox SET status = 'answered', reply_final = ? WHERE id = ?", [
      handoff.context.text || "",
      Number(handoff.context.inboxId),
    ]);
  }
  if (handoff.kind === "x_sign_in" && handoff.context.onboarding === "1") {
    const step = Number(handoff.context.step || 0);
    run(db, "UPDATE direction SET step = ? WHERE id = 1", [Math.max(step, 1)]);
  }
}

function fromRow(row: Record<string, unknown>): Handoff {
  let context: Record<string, string> = {};
  try {
    context = JSON.parse(str(row.context) || "{}") as Record<string, string>;
  } catch {
    context = {};
  }
  return {
    id: Number(row.id),
    kind: str(row.kind) as HandoffKind,
    instruction: str(row.instruction),
    buttonLabel: str(row.button_label),
    openUrl: str(row.open_url),
    resumePath: str(row.resume_path),
    checkKind: str(row.check_kind) as CheckKind,
    context,
    status: str(row.status) === "done" ? "done" : "pending",
    note: str(row.note),
  };
}
