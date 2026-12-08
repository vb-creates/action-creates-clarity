import { DatabaseSync } from "node:sqlite";
import { containsSecret, hasCredentialMaterial } from "../lib/credential-screen";
import type { DB } from "../lib/db";

// Dry-run only. No writes or plaintext backups, including temporary copies.
export function countCredentialRows(db: DB): Record<string, number> {
  const counts: Record<string, number>={};
  const tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  for (const row of tables) {
    const name=String(row.name);
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) continue;
    const cols=db.prepare("SELECT name FROM pragma_table_info(?) WHERE upper(type)='TEXT'").all(name)
      .map(col=>String(col.name)).filter(col=>/^[A-Za-z_][A-Za-z0-9_]*$/u.test(col));
    if (!cols.length) continue;
    let affected=0;
    for (const record of db.prepare(`SELECT ${cols.map(col=>`"${col}"`).join(",")} FROM "${name}"`).iterate()) {
      if (Object.values(record).some(value=>{
        if (typeof value!=="string") return false;
        if (containsSecret(value)) return true;
        if (!/^[\[{]/u.test(value.trimStart())) return false;
        try { return hasCredentialMaterial(JSON.parse(value)); }
        catch { return false; }
      })) affected++;
    }
    if (affected) {
      const label=containsSecret(name) ? "[REDACTED TABLE NAME]" : name;
      counts[label]=(counts[label] || 0)+affected;
    }
  }
  return counts;
}

if (process.argv[1] && /[\\/]scrub-secrets\.ts$/u.test(process.argv[1])) {
  if (process.argv.length!==3 || process.argv[2]!=="--dry-run") {
    console.error("Use --dry-run for a read-only count. No changes or backups are made.");
    process.exitCode=1;
  } else {
    try {
      const db=new DatabaseSync(process.env.ACC_DB_PATH?.trim() || "data/acc.sqlite",{readOnly:true});
      try {
        console.log(JSON.stringify(countCredentialRows(db)));
      } finally {db.close();}
    } catch {
      console.error("The read-only credential scan failed.");
      process.exitCode=1;
    }
  }
}
