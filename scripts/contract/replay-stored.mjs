#!/usr/bin/env node
// Replay stored Notion Write jobs through ACC's parser and validator.
// Usage:
//   node scripts/run.js tsx scripts/contract/replay-stored.mjs /path/to/stored [--handler /path/to/notion-write-v1.mjs]
// Prints verdicts and source counts only. It does not print brief or draft text.

import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { checkV3, contextFromBrief } from "../../lib/study-v3-result.ts";
import { notionResultJson } from "../../lib/notion-write.ts";
import { parseWriteSample } from "../../lib/feed-issues.ts";

const args = process.argv.slice(2).filter(arg => arg !== "--");
const handlerFlag = args.indexOf("--handler");
const handlerPath = handlerFlag >= 0 ? args[handlerFlag + 1] : "";
const dir = args.find(arg => !arg.startsWith("--") && arg !== handlerPath);
if (!dir) {
  console.error("Usage: node scripts/run.js tsx scripts/contract/replay-stored.mjs <stored-dir> [--handler notion-write-v1.mjs]");
  process.exit(2);
}

const handler = handlerPath ? await import(pathToFileURL(path.resolve(handlerPath)).href) : null;
const jobs = fs.readdirSync(dir, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
const rows = [];
for (const name of jobs) {
  const job = path.join(dir, name);
  const briefPath = path.join(job, "brief.json");
  const resultPath = path.join(job, "result.json");
  if (!fs.existsSync(briefPath) || !fs.existsSync(resultPath)) {
    rows.push({job: name, skipped: "no brief.json and result.json"});
    continue;
  }
  const brief = JSON.parse(fs.readFileSync(briefPath, "utf8"));
  const result = JSON.parse(fs.readFileSync(resultPath, "utf8"));
  const sent = contextFromBrief(brief);
  const direct = checkV3(result, sent);
  let payload = "";
  let payloadMatches = null;
  const payloadPath = path.join(job, "payload.md");
  if (fs.existsSync(payloadPath)) {
    try {
      const json = notionResultJson(fs.readFileSync(payloadPath, "utf8"), String(result.request_id || brief.request_id || ""));
      const issue = json ? parseWriteSample(json) : null;
      payload = issue?.rawV3 ? checkV3(issue.rawV3, sent) : "payload did not parse";
      payloadMatches = Boolean(json && JSON.stringify(JSON.parse(json)) === JSON.stringify(result));
    } catch (error) {
      payload = "payload parse error";
      payloadMatches = false;
    }
  }
  const notion = Array.isArray(brief.notion_sources) ? brief.notion_sources : [];
  const roles = {};
  for (const source of notion) roles[source.role || "unknown"] = (roles[source.role || "unknown"] || 0) + 1;
  const learning = brief.writing_learning;
  const row = {
    job: name,
    request_id: brief.request_id || "",
    format: brief.format || "",
    acc: direct || "pass",
    payload: payload || (fs.existsSync(payloadPath) ? "pass" : "absent"),
    payload_matches_result: payloadMatches,
    sources: {
      founder: Array.isArray(brief.founder_sources) ? brief.founder_sources.length : 0,
      notion: notion.length,
      notion_roles: roles,
      posts: Array.isArray(brief.posts) ? brief.posts.length : 0,
      editorial: learning?.editorial?.length || 0,
      arguments: learning?.arguments?.length || 0,
      audience: learning?.audience?.length || 0,
    },
    structure_ref: (result.refs || []).some(ref => ref.use === "structure" && String(ref.id).startsWith("x:")),
    learning_review: Boolean(result.learning_review),
  };
  if (handler?.checkAttribution) {
    const attribution = handler.checkAttribution(brief, result);
    row.handler_attribution = attribution.ok ? "pass" : attribution.error;
    row.attribution_agrees = attribution.ok ? !direct : direct === attribution.error;
  }
  if (handler?.checkLearningReview) {
    const learningReview = handler.checkLearningReview(brief, result);
    row.handler_learning = learningReview.ok ? "pass" : learningReview.error;
  }
  rows.push(row);
}
console.log(JSON.stringify(rows, null, 2));
