import { getDb } from "../lib/db";
import { pushAccOutbox } from "../lib/acc-sync";

const result = await pushAccOutbox(getDb());
if (result.error) {
  console.error(result.error);
  process.exitCode = 1;
}
console.log(`Pushed ${result.pushed}.`);
