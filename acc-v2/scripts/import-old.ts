// Copies everything from the original ACC app into ACC v2.
// Run from acc-v2:  npm run import-old            (reads ../data/acc.sqlite)
//                   npm run import-old -- <file>  (reads another copy)
//
// Before writing anything, it saves a full backup of the ACC v2 database in data/backups/.

import path from "node:path";
import { importOldApp } from "../lib/import-old";

const oldFile = path.resolve(process.argv[2] ?? path.join("..", "data", "acc.sqlite"));
const target = process.env.ACC_DB_PATH?.trim() || path.join("data", "acc.sqlite");
const backupDir = path.join(path.dirname(path.resolve(target)), "backups");

try {
  const result = importOldApp(oldFile, backupDir);
  console.log(`Backed up ACC v2 first: ${result.backup}`);
  console.log(`Imported from ${oldFile} (read-only, not changed):`);
  console.log(`  ${result.people} people, ${result.events} history events, ${result.openPosts} posts waiting for a reply`);
  console.log(`  ${result.blocked} permanent blocks (opt-outs, do not engage, never show, not a fit)`);
  console.log(`  ${result.journal} journal entries, ${result.posts} published posts, ${result.voiceSamples} voice samples`);
  if (result.profileFields.length) console.log(`  Filled in profile: ${result.profileFields.join(", ")}`);
  console.log("Running this again adds nothing twice. To undo, restore the backup file above.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  console.error("Nothing was imported.");
  process.exit(1);
}
