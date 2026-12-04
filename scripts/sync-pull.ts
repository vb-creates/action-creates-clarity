import { getDb } from "../lib/db";
import { pullFeed } from "../lib/acc-sync";

const result = await pullFeed(getDb());
console.log(`New ${result.new}. Updated ${result.updated}. Unchanged ${result.unchanged}. Drafts ${result.drafts}.`);
