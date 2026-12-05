import fs from "node:fs";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { standalonePost } from "./my-posts.mjs";

export function archivePosts(input) {
  const data=JSON.parse(input.replace(/^\uFEFF?\s*(?:window\.YTD\.tweets?\.part\d+\s*=\s*)?/u, "").replace(/;\s*$/u, ""));
  if (!Array.isArray(data)) throw Error("Choose a tweets.js file from your own X archive.");
  return data.flatMap(entry=>{
    const post=entry?.tweet;
    if (!post || post.retweeted_status || post.in_reply_to_status_id || post.in_reply_to_status_id_str) return [];
    const id=String(post.id_str || "");
    const text=String(post.note_tweet?.text || post.full_text || post.text || "").trim();
    const created=Date.parse(post.created_at);
    if (!/^\d+$/u.test(id) || !standalonePost({...post,id,text}) || /^RT @/u.test(text) || !Number.isFinite(created)) return [];
    const full=Boolean(post.note_tweet?.text || typeof post.full_text==="string" && post.truncated!==true &&
      !/(?:…|\.\.\.)(?:\s+https?:\/\/\S+)?$/u.test(text));
    return [{id,text,textState:full ? "full" : "unknown",createdAt:new Date(created).toISOString()}];
  });
}

export function importArchivePosts(db, posts, apply=false) {
  const find=db.prepare("SELECT id,removed,text_state FROM content_posts WHERE id=?");
  const insert=apply && db.prepare("INSERT INTO content_posts(id,text,text_state,created_at) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING");
  const complete=apply && db.prepare("UPDATE content_posts SET text=?,text_state='full' WHERE id=? AND removed=0 AND text_state<>'full'");
  const counts={newPosts:0,verifiedTextUpgrades:0,unchanged:0};
  for (const post of new Map(posts.map(post=>[post.id,post])).values()) {
    const previous=find.get(post.id);
    if (!previous) {
      insert && insert.run(post.id,post.text,post.textState,post.createdAt);
      counts.newPosts++;
    } else if (!previous.removed && previous.text_state!=="full" && post.textState==="full") {
      complete && complete.run(post.text,post.id);
      counts.verifiedTextUpgrades++;
    } else counts.unchanged++;
  }
  return counts;
}

async function main() {
  const [, , store, archive, ...options]=process.argv;
  if (!store || !archive || options.length>1 || options[0] && options[0]!=="--apply") {
    process.stderr.write("Usage: node scripts/content/import-x-archive.mjs <ACC database> <tweets.js> [--apply]\n");
    process.exitCode=1;
  } else {
    const apply=options.includes("--apply");
    const posts=archivePosts(fs.readFileSync(archive,"utf8"));
    const original=path.resolve(store);
    if (!fs.statSync(original).isFile()) throw Error("Choose an existing ACC database file.");
    const db=new DatabaseSync(original,{readOnly:!apply});
    try {
      const counts=importArchivePosts(db,posts);
      if (!apply || !counts.newPosts && !counts.verifiedTextUpgrades) {console.log({preview:!apply,...counts});return;}
      if (apply) {
        const dir=path.join(path.dirname(original),"backups");
        fs.mkdirSync(dir,{recursive:true});
        const copy=path.join(dir,`before-x-archive-${new Date().toISOString().replace(/[:.]/gu,"-")}.sqlite`);
        await backup(db,copy);
        const check=new DatabaseSync(copy,{readOnly:true});
        try { if (check.prepare("PRAGMA integrity_check").get()?.integrity_check!=="ok") throw Error("Backup integrity check failed."); }
        finally {check.close();}
        db.exec("PRAGMA busy_timeout=5000; BEGIN IMMEDIATE");
        try {
          const imported=importArchivePosts(db,posts,true);
          db.exec("COMMIT");
          console.log({backup:copy,...imported});
        } catch (error) {db.exec("ROLLBACK");throw error;}
      }
    } finally {db.close();}
  }
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  main().catch(error=>{
    console.error(error instanceof Error && error.message.startsWith("Backup integrity") ? error.message : "Archive import failed. No rows from the failed import were saved.");
    process.exitCode=1;
  });
}
