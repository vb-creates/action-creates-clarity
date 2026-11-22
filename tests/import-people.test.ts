import assert from "node:assert/strict";
import test from "node:test";
import { dmUrl, limitDay1 } from "../lib/cadence";
import { listDue } from "../lib/cadence-store";
import { ensurePersonDrafts } from "../lib/cadence-store";
import { all } from "../lib/sql";
import { DM_IMPORT_NOTE, importPeopleFile } from "../lib/import-people";
import { get } from "../lib/sql";
import { run } from "../lib/sql";
import { tempDb } from "./helpers";

const file = "data/import/reply_guy_people.json";
const today = new Date("2026-11-15T08:40:00+05:30");

test("importing the reply guy file twice keeps 52 people and does not overwrite edits", () => {
  const db = tempDb();
  try {
    const first = importPeopleFile(db, file, today);
    const second = importPeopleFile(db, file, today);
    assert.equal(first.people, 52);
    assert.equal(first.active, 51);
    assert.equal(first.inConversation, 1);
    const engaging = all(db, "SELECT people.handle FROM cadence JOIN people ON people.id = cadence.person_id WHERE cadence.stage = 'engaging'").map((row) => String(row.handle));
    assert.deepEqual(engaging, []);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence WHERE status = 'active' AND stage = 'dm' AND day1_due != ''")?.n), 51);
    assert.deepEqual(second, first);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM people")?.n), 52);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_assets")?.n), 0);

    const mick = get(db, "SELECT id FROM people WHERE handle = 'mickdeboer'");
    assert.ok(mick?.id !== undefined);
    assert.equal(get(db, "SELECT status FROM cadence WHERE person_id = ?", [mick.id])?.status, "in_conversation");
    assert.equal(get(db, "SELECT body FROM cadence_notes WHERE person_id = ?", [mick.id])?.body, DM_IMPORT_NOTE);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_notes WHERE person_id = ?", [mick.id])?.n), 1);

    const isaac = get(db, "SELECT id, x_user_id FROM people WHERE handle = 'mrresultss'");
    assert.ok(isaac?.id !== undefined);
    assert.equal(isaac.x_user_id, "1742234429865488384");
    assert.equal(dmUrl("mrresultss", String(isaac?.x_user_id)), "https://x.com/messages/compose?recipient_id=1742234429865488384");
    const simon = get(db, "SELECT x_user_id FROM people WHERE handle = 'simonvhardy'");
    assert.equal(String(simon?.x_user_id || ""), "");
    assert.equal(dmUrl("simonvhardy", ""), "https://x.com/simonvhardy");

    const before = Number(get(db, "SELECT COUNT(*) AS n FROM cadence_exchanges")?.n);
    importPeopleFile(db, file, today);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_exchanges")?.n), before);

    run(db, "UPDATE cadence SET status = 'opt_out', context_notes = 'VB edited this' WHERE person_id = ?", [isaac?.id]);
    importPeopleFile(db, file, today);
    const edited = get(db, "SELECT status, context_notes FROM cadence WHERE person_id = ?", [isaac?.id]);
    assert.equal(edited?.status, "opt_out");
    assert.equal(edited?.context_notes, "VB edited this");
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_assets")?.n), 0);

    ensurePersonDrafts(db, Number(isaac?.id));
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_assets WHERE person_id = ?", [isaac?.id])?.n), 0);
    const active = all(db, "SELECT person_id FROM cadence WHERE status = 'active' LIMIT 1")[0];
    assert.ok(active, "Missing active cadence fixture");
    assert.ok(typeof active.person_id === "number", "Expected a numeric active fixture person ID");
    ensurePersonDrafts(db, active.person_id);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_assets WHERE person_id = ?", [active.person_id])?.n), 8);

    const due = listDue(db, "2026-11-15").filter((item) => item.kind === "day1");
    assert.ok(due.length >= 6);
    for (let i = 1; i < due.length; i += 1) {
      if (!due[i - 1].lastReplyAt || !due[i].lastReplyAt) {
        assert.equal(due[i].lastReplyAt, "");
      } else {
        assert.ok(due[i - 1].lastReplyAt >= due[i].lastReplyAt);
      }
    }
    const capped = limitDay1(due);
    assert.equal(capped.visible.length, 5);
    assert.equal(capped.hiddenDay1, due.length - 5);
    assert.equal(capped.visible[0].lastReplyAt, due[0].lastReplyAt);
  } finally {
    db.close();
  }
});
