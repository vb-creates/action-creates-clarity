import { getSetting, setSetting } from "./sql";
import type { DB } from "./db";

export const PEOPLE_V2_RESET = "people_v2_reset_2026_11_22";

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
