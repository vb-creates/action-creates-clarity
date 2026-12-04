import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";

const ID = "bge-small-en-v1.5";
const HASH = "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4";
const fileHash = value => createHash("sha256").update(value).digest("hex");
const input = [];
for await (const chunk of process.stdin) input.push(chunk);
try {
  // The worker needs no credentials, network, or model downloads.
  globalThis.fetch = async () => { throw Error("Remote embedding is disabled."); };
  const { root, cache, passages, queries, prune } = JSON.parse(Buffer.concat(input).toString("utf8"));
  const models = resolve(root, "models");
  if (fileHash(readFileSync(join(models, ID, "onnx", "model_quantized.onnx"))) !== HASH) throw Error("Unexpected model revision.");
  const runtime = join(root, "node_modules", "@huggingface", "transformers", "dist", "transformers.node.mjs");
  const {env,pipeline} = await import(pathToFileURL(runtime).href);
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = models;
  env.useFSCache = false;
  const encoder = await pipeline("feature-extraction", ID, {
    device:"cpu", dtype:"q8", local_files_only:true,
    session_options:{intraOpNumThreads:4,interOpNumThreads:1}
  });
  async function embed(texts) {
    if (!texts.length) return [];
    const out = await encoder(texts, {pooling:"cls",normalize:true,truncation:true});
    if (out.dims[0] !== texts.length || out.dims[1] !== 384) throw Error("Invalid embeddings.");
    return texts.map((_, i) => out.data.slice(i*384,(i+1)*384));
  }
  const db = new DatabaseSync(cache);
  db.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS vectors(hash TEXT PRIMARY KEY, value BLOB NOT NULL)");
  const get = db.prepare("SELECT value FROM vectors WHERE hash=?");
  const put = db.prepare("INSERT OR REPLACE INTO vectors VALUES(?,?)");
  const keys = passages.map(text=>fileHash(HASH+"\0"+text));
  const vectors = keys.map(key=>{
    const bytes=get.get(key)?.value;
    return bytes?.length===1536 ? new Float32Array(bytes.slice().buffer) : null;
  });
  const missing = vectors.flatMap((value, index) => value ? [] : [index]);
  for (let i=0;i<missing.length;i+=24) {
    const batch=missing.slice(i,i+24);
    const data=await embed(batch.map(index=>passages[index]));
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const [n,index] of batch.entries()) {
        vectors[index]=data[n];
        put.run(keys[index],Buffer.from(data[n].buffer));
      }
      db.exec("COMMIT");
    } catch(error) { db.exec("ROLLBACK"); throw error; }
  }
  if (prune) {
    // Reconcile against the full eligible inventory only. A restricted search
    // is a subset and cannot report that a source was removed.
    const allowed = new Set(keys);
    const remove = db.prepare("DELETE FROM vectors WHERE hash=?");
    db.exec("BEGIN IMMEDIATE");
    try {
      for (const {hash} of db.prepare("SELECT hash FROM vectors").all())
        if (!allowed.has(hash)) remove.run(hash);
      db.exec("COMMIT");
    } catch(error) { db.exec("ROLLBACK"); throw error; }
  }
  if (queries.length) {
    const anchors=await embed(queries.map(text=>"Represent this sentence for searching relevant passages: "+text));
    const scores=vectors.map(vector=>Math.max(...anchors.map(anchor=>{
      let score=0;
      for (let i=0;i<384;i++) score+=vector[i]*anchor[i];
      return score;
    })));
    process.stdout.write(JSON.stringify(scores));
  } else process.stdout.write("[]");
  db.close();
  await encoder.dispose();
} catch {
  // Upstream errors can contain paths or private text. Keep them out of logs.
  process.exitCode = 1;
}
