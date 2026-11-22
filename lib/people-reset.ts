import { VB_HANDLE, VB_USER_ID } from "./text";
import { all, getSetting, run, setSetting, str } from "./sql";
import type { DB } from "./db";

export const PEOPLE_V2_RESET = "people_v2_reset_2026_11_22";
export const VB_SELF_PURGE = "vb_self_purge_2026_11_22";

export function purgeVbSelf(db: DB): void {
  if (getSetting(db, VB_SELF_PURGE) === "done") return;
  const ids = all(db, "SELECT id FROM people WHERE lower(handle) = ? OR x_user_id = ?", [VB_HANDLE, VB_USER_ID]).map((row) => Number(row.id));
  for (const id of ids) {
    run(db, "DELETE FROM people_flow WHERE person_id = ?", [id]);
    run(db, "DELETE FROM people_history WHERE person_id = ?", [id]);
    run(db, "DELETE FROM cadence WHERE person_id = ?", [id]);
    run(db, "DELETE FROM people WHERE id = ?", [id]);
  }
  for (const row of all(db, "SELECT conversation_id, payload FROM x_chats")) {
    try {
      const payload = JSON.parse(str(row.payload)) as { participant?: { username?: string; id?: string } };
      const handle = payload.participant?.username || "";
      const userId = payload.participant?.id || "";
      if (handle.replace(/^@/, "").toLowerCase() === VB_HANDLE || userId === VB_USER_ID) {
        run(db, "DELETE FROM x_chats WHERE conversation_id = ?", [str(row.conversation_id)]);
      }
    } catch {
      continue;
    }
  }
  setSetting(db, VB_SELF_PURGE, "done");
}

export function resetPeopleV2(db: DB): void {
  if (getSetting(db, PEOPLE_V2_RESET) === "done") return;
  db.exec(`
    UPDATE cadence SET
      dm_sent_on = '',
      followup_sent_on = '',
      dm_replied_on = '',
      sell_sent_on = '',
      status = CASE WHEN status IN ('in_conversation', 'invited', 'dormant') THEN 'active' ELSE status END,
      stage = CASE WHEN stage IN ('dm', 'conversation') THEN 'public' ELSE stage END;
    UPDATE cadence SET feed_queue = ''
      WHERE feed_queue = 'new_today' AND (feed_source = 'growth_list' OR feed_source = '');
    UPDATE cadence SET feed_queue = ''
      WHERE feed_queue = 'waiting' AND (last_reply_at = '' OR last_reply_at < '2026-11-22');
  `);
  setSetting(db, PEOPLE_V2_RESET, "done");
}
