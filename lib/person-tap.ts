import { OUTBOX_FILE, appendOutbox, buildUndoEvent, dropOutboxEvent, enqueueCadenceTap, nextDueOf, outboxUndoes, schedulePush, stageMark, type SyncAction } from "./acc-sync";
import { dmTapPlan, type DmQueue } from "./cadence";
import { clearSnooze, saveRating, snoozePerson } from "./dm-memory";
import { clearPublicReturn, queuePublicReturn } from "./public-return";
import { confirmReplied, loadCadence, optOutPerson, recordExchange, replyInCadence } from "./cadence-store";
import type { DB } from "./db";
import { istDate, istStamp, shiftDay } from "./ist";
import { all, get, run, str } from "./sql";

const TAP_INTENTS = new Set(["replied", "they_replied", "opt_out", "sent_dm", "replied_dm", "sent_invite", "skip", "no_dm", "remind_later", "rate_dm"]);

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
    const snap = cadenceSnap(db, personId);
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
    } else if (intent === "sent_invite") {
      const today = istDate();
      const plan = dmTapPlan("sell_due", today, "sent");
      run(db, "UPDATE cadence SET sell_sent_on = ? WHERE person_id = ?", [today, personId]);
      enqueueCadenceTap(db, {
        personId,
        action: plan.action,
        draftText: fields.draftText || "",
        stageBefore: plan.stageBefore,
        stageAfter: plan.stageAfter,
        nextDue: plan.nextDue,
        eventId,
      }, outbox);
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
    } else if (intent === "no_dm") {
      const post = queuePublicReturn(db, personId);
      enqueueCadenceTap(db, {
        personId,
        action: "vb_no_dm",
        draftText: fields.draftText || "",
        tweetId: post?.tweetId || "",
        stageBefore: fields.queue || "dm_day1_due",
        stageAfter: "no_dm",
        nextDue: "",
        eventId,
      }, outbox);
    } else if (intent === "remind_later") {
      const today = istDate();
      const until = /^\d{4}-\d{2}-\d{2}$/.test(fields.until || "") && (fields.until || "") > today ? fields.until : shiftDay(today, 3);
      snoozePerson(db, personId, until);
      enqueueCadenceTap(db, {
        personId,
        action: "vb_remind_later",
        draftText: fields.draftText || "",
        stageBefore: fields.queue || "dm_day1_due",
        stageAfter: fields.queue || "dm_day1_due",
        nextDue: until,
        eventId,
      }, outbox);
    } else if (intent === "rate_dm") {
      const rating = fields.rating || "";
      saveRating(db, personId, rating, fields.draftText || "", istStamp());
      enqueueCadenceTap(db, {
        personId,
        action: "dm_self_rating",
        draftText: fields.draftText || "",
        stageBefore: fields.queue || "dm_day1_due",
        stageAfter: rating,
        nextDue: "",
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
      const beforeIds = Array.isArray(snap.exchangeIds) ? snap.exchangeIds : [];
      const added = exchangeIds(db, personId).filter((id) => !beforeIds.includes(id));
      run(db, "INSERT INTO tap_events (event_id, person_id, action, created_at, tweet_id, handle, before_json) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(event_id) DO NOTHING", [
        eventId,
        personId,
        intent === "replied" ? "vb_replied" : intent,
        istStamp(),
        tweetId,
        handle,
        JSON.stringify({ ...snap, addedExchangeIds: added, draftId: Number(fields.draftId || 0) }),
      ]);
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "Could not save that." };
  }
}

export function applyUndo(db: DB, fields: Record<string, string>, outbox = ""): { ok: true; duplicate?: boolean } | { ok: false; error: string } {
  const eventId = fields.eventId || "";
  const undoEventId = fields.undoEventId || "";
  if (!eventId || !undoEventId) return { ok: false, error: "Missing the action to undo." };
  const file = outbox || OUTBOX_FILE;
  if (get(db, "SELECT event_id FROM tap_events WHERE undoes_event_id = ? OR event_id = ?", [eventId, undoEventId])) return { ok: true, duplicate: true };
  if (outboxUndoes(eventId, file)) return { ok: true, duplicate: true };
  const tap = get(db, "SELECT person_id, action, before_json FROM tap_events WHERE event_id = ?", [eventId]);
  const personId = Number(tap?.person_id || fields.personId || 0);
  if (!personId) return { ok: true, duplicate: true };
  restoreCadence(db, personId, str(tap?.before_json));
  if (str(tap?.action) === "remind_later") clearSnooze(db, personId);
  if (str(tap?.action) === "no_dm") clearPublicReturn(db, personId);
  run(db, "DELETE FROM tap_events WHERE event_id = ?", [eventId]);
  const dropped = dropOutboxEvent(eventId, file);
  const person = get(db, "SELECT handle, x_user_id FROM people WHERE id = ?", [personId]);
  if (!dropped) {
    appendOutbox(buildUndoEvent({
      handle: str(person?.handle),
      xUserId: str(person?.x_user_id),
      undoesEventId: eventId,
      eventId: undoEventId,
    }), file);
    if (file === OUTBOX_FILE) schedulePush(db);
  }
  run(db, "INSERT INTO tap_events (event_id, person_id, action, created_at, tweet_id, handle, undoes_event_id) VALUES (?, ?, 'undo', ?, '', ?, ?) ON CONFLICT(event_id) DO NOTHING", [
    undoEventId,
    personId,
    istStamp(),
    str(person?.handle).replace(/^@+/, "").toLowerCase(),
    eventId,
  ]);
  return { ok: true };
}

function cadenceSnap(db: DB, personId: number): Record<string, string | number | number[]> {
  const row = get(db, `SELECT status, stage, public_touches, next_public_on, engaged, day1_due, day1_sent_on, day4_due, day4_sent_on, replied, follow_up_on, dm_sent_on, followup_sent_on, dm_replied_on, sell_sent_on FROM cadence WHERE person_id = ?`, [personId]);
  return {
    status: str(row?.status),
    stage: str(row?.stage),
    public_touches: Number(row?.public_touches || 0),
    next_public_on: str(row?.next_public_on),
    engaged: Number(row?.engaged || 0),
    day1_due: str(row?.day1_due),
    day1_sent_on: str(row?.day1_sent_on),
    day4_due: str(row?.day4_due),
    day4_sent_on: str(row?.day4_sent_on),
    replied: Number(row?.replied || 0),
    follow_up_on: str(row?.follow_up_on),
    dm_sent_on: str(row?.dm_sent_on),
    followup_sent_on: str(row?.followup_sent_on),
    dm_replied_on: str(row?.dm_replied_on),
    sell_sent_on: str(row?.sell_sent_on),
    exchangeIds: exchangeIds(db, personId),
  };
}

function exchangeIds(db: DB, personId: number): number[] {
  return all(db, "SELECT id FROM cadence_exchanges WHERE person_id = ?", [personId]).map((row) => Number(row.id));
}

function restoreCadence(db: DB, personId: number, raw: string): void {
  if (!raw) return;
  let snap: Record<string, unknown> = {};
  try {
    snap = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return;
  }
  run(db, `UPDATE cadence SET status = ?, stage = ?, public_touches = ?, next_public_on = ?, engaged = ?, day1_due = ?, day1_sent_on = ?, day4_due = ?, day4_sent_on = ?, replied = ?, follow_up_on = ?, dm_sent_on = ?, followup_sent_on = ?, dm_replied_on = ?, sell_sent_on = ? WHERE person_id = ?`, [
    str(snap.status) || "active",
    str(snap.stage) || "engaging",
    Number(snap.public_touches || 0),
    str(snap.next_public_on),
    Number(snap.engaged || 0),
    str(snap.day1_due),
    str(snap.day1_sent_on),
    str(snap.day4_due),
    str(snap.day4_sent_on),
    Number(snap.replied || 0),
    str(snap.follow_up_on),
    str(snap.dm_sent_on),
    str(snap.followup_sent_on),
    str(snap.dm_replied_on),
    str(snap.sell_sent_on),
    personId,
  ]);
  const kept = new Set(Array.isArray(snap.exchangeIds) ? snap.exchangeIds.map(Number) : []);
  for (const id of exchangeIds(db, personId)) {
    if (!kept.has(id)) run(db, "DELETE FROM cadence_exchanges WHERE id = ?", [id]);
  }
  const added = Array.isArray(snap.addedExchangeIds) ? snap.addedExchangeIds.map(Number) : [];
  for (const id of added) run(db, "DELETE FROM cadence_exchanges WHERE id = ?", [id]);
  const draftId = Number(snap.draftId || 0);
  if (draftId) run(db, "UPDATE cadence_drafts SET used_on = '' WHERE id = ? AND person_id = ?", [draftId, personId]);
}
