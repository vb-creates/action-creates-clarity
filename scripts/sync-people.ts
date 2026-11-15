import path from "node:path";
import { getDb } from "../lib/db";
import { DEFAULT_FEED, syncPeopleFile } from "../lib/sync-feed";

const file = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(DEFAULT_FEED);
const result = syncPeopleFile(getDb(), file);
console.log(`New ${result.new}. Updated ${result.updated}. Unchanged ${result.unchanged}. Drafts ${result.drafts}. Rejected ${result.rejected.length}.`);
for (const row of result.rejected) console.log(`Rejected ${row.index} ${row.handle}: ${row.reason}`);