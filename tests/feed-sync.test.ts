import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncPeopleJson } from "../lib/import-people";
import { get } from "../lib/sql";
import { run } from "../lib/sql";
import { syncPeopleFile } from "../lib/sync-feed";
import { tempDb } from "./helpers";

const sample = JSON.parse(fs.readFileSync("tests/fixtures/feed-sample.json", "utf8")) as {
  people: Array<Record<string, unknown>>;
};

test("feed sync inserts, skips an identical file, updates one exchange, renames by id, and keeps opt-out", () => {
  const db = tempDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-feed-"));
  const file = path.join(dir, "reply_guy_contacts.json");
  try {
    const first = syncPeopleJson(db, JSON.stringify(sample));
    assert.equal(first.new, 2);
    assert.equal(first.updated, 0);
    assert.equal(first.unchanged, 0);
    assert.equal(get(db, "SELECT stage FROM cadence WHERE person_id = (SELECT id FROM people WHERE handle = 'ada_example')")?.stage, "dm");
    assert.equal(get(db, "SELECT stage, day1_due FROM cadence WHERE person_id = (SELECT id FROM people WHERE handle = 'ben_example')")?.stage, "engaging");
    assert.equal(get(db, "SELECT day1_due FROM cadence WHERE person_id = (SELECT id FROM people WHERE handle = 'ben_example')")?.day1_due, "");

    const second = syncPeopleJson(db, JSON.stringify(sample));
    assert.equal(second.new, 0);
    assert.equal(second.updated, 0);
    assert.equal(second.unchanged, 2);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM people")?.n), 2);

    const changed = structuredClone(sample);
    (changed.people[0].exchanges as Array<Record<string, unknown>>).push({
      date: "2026-11-15T12:00:00+05:30",
      side: "vb",
      type: "reply_by_vb",
      link: "https://x.com/VaibhavCreates/status/99",
      note: "One more reply.",
    });
    const third = syncPeopleJson(db, JSON.stringify(changed));
    assert.equal(third.new, 0);
    assert.equal(third.updated, 1);
    assert.equal(third.unchanged, 1);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM people")?.n), 2);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM cadence_exchanges WHERE link = 'https://x.com/VaibhavCreates/status/99'")?.n), 1);

    const renamed = structuredClone(sample);
    renamed.people[1].handle = "@ben_renamed";
    const fourth = syncPeopleJson(db, JSON.stringify(renamed));
    assert.equal(fourth.new, 0);
    assert.ok(fourth.updated >= 1);
    assert.equal(get(db, "SELECT handle FROM people WHERE x_user_id = '1002'")?.handle, "ben_renamed");
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM people WHERE x_user_id = '1002'")?.n), 1);

    run(db, "UPDATE cadence SET status = 'opt_out' WHERE person_id = (SELECT id FROM people WHERE x_user_id = '1002')");
    const again = structuredClone(renamed);
    (again.people[1].exchanges as Array<Record<string, unknown>>).push({
      date: "2026-11-15T13:00:00+05:30",
      side: "them",
      type: "they_replied_to_vb",
      link: "https://x.com/ben_renamed/status/3",
      note: "",
    });
    syncPeopleJson(db, JSON.stringify(again));
    assert.equal(get(db, "SELECT status, stage FROM cadence WHERE person_id = (SELECT id FROM people WHERE x_user_id = '1002')")?.status, "opt_out");

    const bad = structuredClone(sample);
    bad.people.push({ handle: "", x_user_id: "", exchanges: "nope" });
    const rejected = syncPeopleJson(db, JSON.stringify(bad));
    assert.equal(rejected.rejected.length, 1);
    assert.equal(Number(get(db, "SELECT COUNT(*) AS n FROM people")?.n), 2);

    fs.writeFileSync(file, JSON.stringify(sample));
    const fromFile = syncPeopleFile(db, file);
    assert.equal(fromFile.new + fromFile.updated + fromFile.unchanged >= 2, true);
  } finally {
    db.close();
  }
});
