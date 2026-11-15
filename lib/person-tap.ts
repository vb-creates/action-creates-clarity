import { enqueueCadenceTap, nextDueOf, stageMark, type SyncAction } from "./acc-sync";
import { dmTapPlan, type DmQueue } from "./cadence";
import { confirmReplied, loadCadence, optOutPerson, recordExchange, replyInCadence } from "./cadence-store";
import type { DB } from "./db";
import { istDate, istStamp } from "./ist";
import { get, run, str } from "./sql";

const TAP_INTENTS = new Set(["replied", "they_replied", "opt_out", "sent_dm", "replied_dm", "skip"]);

export function isPersonTap(intent: string): boolean {
  return TAP_INTENTS.has(intent);
}

export function applyPersonTap(db: DB, fields: Record<string, string>, outbox?: string): { ok: true; duplicate?: boolean } | { ok: false; error: string } {
  const personId = Number(fields.personId);
  const intent = fields.intent || "";
  const eventId = fields.eventId || "";
  if (!personId || !isPersonTap(intent)) return { ok: false, error: "That action is not a tap." };
  if (eventId && get(db, "SELECT event_id FROM tap_events WHERE event_id = ?", [eventId])) return { ok: true, duplicate: true };
  try {
    const before = loadCadence(db, personId);
    const person = get(db, "SELECT handle FROM people WHERE id = ?", [personId]);
    const handle = str(person?.handle).replace(/^@+/, "").toLowerCase();
    let tweetId = fields.tweetId || "";
    if (!tweetId && fields.draftId) tweetId = str(get(db, "SELECT reply_to_tweet_id FROM cadence_drafts WHERE id = ? AND person_id = ?", [Number(fields.draftId), personId])?.reply_to_tweet_id);
    if (!tweetId) tweetId = /status\/(\d+)/.exec(fields.postUrl || "")?.[1] || "";
    if (intent === "replied") {
      const link = fields.replyUrl || fields.postUrl || "";
      confirmReplied(db, personId, link, new Date(), fields.draftText || "", Number(fields.draftId || 0));
    } else if (intent === "they_replied") {
      const state = loadCadence(db, personId);
      if (state && (state.stage === "public" || state.stage === "engaging") && !state.day1Due) {
        recordExchange(db, personId, { side: "them", date: istDate(), link: fields.replyUrl || "", note: "" });
      } else replyInCadence(db, personId);
    } else if (intent === "sent_dm" || intent === "replied_dm") {
      const queue = (fields.queue || "dm_day1_due") as DmQueue;
      const today = istDate();
      const plan = dmTapPlan(queue, today, intent === "sent_dm" ? "sent" : "replied");
      if (intent === "sent_dm" && queue === "day4_due") run(db, "UPDATE cadence SET followup_sent_on = ? WHERE person_id = ?", [today, personId]);
      else if (intent === "sent_dm") run(db, "UPDATE cadence SET dm_sent_on = ? WHERE person_id = ?", [today, personId]);
      else run(db, "UPDATE cadence SET dm_replied_on = ?, status = 'in_conversation', stage = 'conversation', replied = 1 WHERE person_id = ?", [today, personId]);
      enqueueCadenceTap(db, {
        personId,
        action: plan.action,
        draftText: fields.draftText || "",
        stageBefore: plan.stageBefore,
        stageAfter: plan.stageAfter,
        nextDue: plan.nextDue,
        eventId,
      }, outbox);
    } else if (intent === "opt_out") optOutPerson(db, personId);
    else if (intent === "skip") {
      enqueueCadenceTap(db, {
        personId,
        action: "skip",
        tweetId,
        stageBefore: fields.queue || "new_today",
        stageAfter: "skipped",
        nextDue: "",
        eventId,
      }, outbox);
    }
    if (intent === "replied" || intent === "they_replied" || intent === "opt_out") {
      const after = loadCadence(db, personId);
      if (before && after) {
        const action: SyncAction = intent === "replied" ? "vb_replied" : intent === "they_replied" ? "they_replied" : "opt_out";
        enqueueCadenceTap(db, {
          personId,
          action,
          draftId: intent === "replied" ? Number(fields.draftId || 0) : 0,
          draftText: fields.draftText || "",
          tweetId,
          stageBefore: stageMark(before),
          stageAfter: stageMark(after),
          nextDue: nextDueOf(after),
          eventId,
        }, outbox);
      }
    }
    if (eventId) {
      run(db, "INSERT INTO tap_events (event_id, person_id, action, created_at, tweet_id, handle) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING", [
        eventId,
        personId,
        intent === "replied" ? "vb_replied" : intent,
        istStamp(),
        tweetId,
        handle,
      ]);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save that." };
  }
}
