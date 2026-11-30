// Copies everything from the original ACC app into ACC v2.
// Run from acc-v2:  npm run import-old            (reads ../data/acc.sqlite)
//                   npm run import-old -- <file>  (reads another copy)

import fs from "node:fs";
import path from "node:path";
import { importOldApp } from "../lib/import-old";

const file = path.resolve(process.argv[2] ?? path.join("..", "data", "acc.sqlite"));

if (!fs.existsSync(file)) {
  console.error(`No old ACC database at ${file}. Pass its path: npm run import-old -- <file>`);
  process.exit(1);
}

const result = importOldApp(file);
console.log(`Imported from ${file}:`);
console.log(`  ${result.people} people, ${result.events} history events, ${result.openPosts} posts waiting for a reply`);
console.log(`  ${result.journal} journal entries, ${result.posts} published posts, ${result.voiceSamples} voice samples`);
if (result.profileFields.length) console.log(`  Filled in profile: ${result.profileFields.join(", ")}`);
console.log("Your old app was only read, never changed. Running this again adds nothing twice.");
