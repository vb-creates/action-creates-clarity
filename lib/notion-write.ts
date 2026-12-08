import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { parseWriteSample } from "./feed-issues";
import { notionToken } from "./xguard";

// The private transport parent shared by the founder. Never infer a destination
// from source text, returned URLs, the sync allowlist or a webhook callback.
export const WRITE_PARENT = "4258dd86-df1b-81c5-928d-ea897d251c7c";
export const PRIVATE_WRITE = "notion_write_v1";
type Env = Partial<NodeJS.ProcessEnv>;
const pageId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
type Page = { id: string; public_url: string | null; archived: boolean; in_trash?: boolean; parent: {page_id?: string} };
type Block = {type: string; code?: TextBlock; paragraph?: TextBlock};
type TextBlock = {language?: string; rich_text: {plain_text: string}[]};

function plain(block?: TextBlock) {
  return block?.rich_text.map(span => span.plain_text).join("") ?? "";
}

// When Notion materializes the Markdown fences, their contents are in native
// code blocks. A literal Markdown update can also arrive as paragraph text.
function completedResult(blocks: Block[], requestId: string) {
  const marker = "ACC COMPLETE " + requestId;
  const invalid = "Completed result must contain JSON fences followed by its completion marker.";
  if (!blocks.length) return null;
  if (blocks.every(block => block.type === "paragraph")) {
    const lines = blocks.map(block => plain(block.paragraph)).join("\n").replace(/\r\n/g,"\n").trimEnd().split("\n");
    const last = lines.pop()!;
    if (!last.startsWith("ACC COMPLETE ")) return null;
    if (last !== marker) throw Error("The private completion marker belongs to a different request.");
    const chunks: string[] = [];
    let fence = "";
    let content: string[] = [];
    for (const line of lines) {
      if (fence) {
        if (line === fence) {
          chunks.push(content.join("\n"));
          content = [];
          fence = "";
        } else content.push(line);
      } else if (line.trim()) {
        const open = /^(`{3,})json[ \t]*$/i.exec(line);
        if (!open) throw Error(invalid);
        fence = open[1];
      }
    }
    if (fence || !chunks.length) throw Error(invalid);
    return chunks.join("");
  }
  const last = blocks.at(-1);
  const lastText = last?.type === "paragraph" ? plain(last.paragraph) : "";
  if (!lastText.startsWith("ACC COMPLETE ")) return null;
  if (lastText !== marker) throw Error("The private completion marker belongs to a different request.");
  const content = blocks.slice(0,-1);
  if (content.some(block => block.type !== "code" || block.code?.language !== "json")) throw Error(invalid);
  return content.map(block => plain(block.code)).join("");
}

// The writer returns one Markdown page: JSON fences, then `ACC COMPLETE <id>`.
// This is the paragraph form of the same check readNotionWrite uses.
export function notionResultJson(markdown: string, requestId: string): string | null {
  const lines = markdown.replace(/\r\n/g, "\n").trimEnd().split("\n");
  const blocks: Block[] = lines.map(line => ({type: "paragraph", paragraph: {rich_text: [{plain_text: line}]}}));
  return completedResult(blocks, requestId);
}

function client(env: Env, send: typeof fetch) {
  const token = notionToken({ACC_NOTION_TOKEN:env.ACC_NOTION_TOKEN});
  if (!token) throw Error("Configure the existing ACC Notion connection.");
  return async function api<T>(path: string, method = "GET", body?: object): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const response = await send("https://api.notion.com/v1/" + path, {
        method, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
        headers: {Authorization: "Bearer " + token, "Notion-Version": "2025-09-03", "Content-Type": "application/json"},
        ...(body ? {body: JSON.stringify(body)} : {}),
      });
      if (response.status === 429 && attempt < 2) {
        const seconds = Number(response.headers.get("retry-after") || 1);
        if (seconds >= 0 && seconds <= 10) { await pause(seconds * 1000); continue; }
      }
      if (!response.ok) throw Error("Private Notion transport returned HTTP " + response.status + ". Check page access and connection permissions.");
      return response.json();
    }
  };
}

function checkPage(page: Page, expected: string, child: boolean) {
  if (page.id !== expected || !pageId.test(expected) || page.archived || page.in_trash ||
      page.public_url !== null || (child && page.parent?.page_id !== WRITE_PARENT))
    throw Error("The Notion page is unavailable, published or outside the designated private parent.");
}
const rich = (content: string) => ({type: "text", text: {content}});

// Each block is independently within Notion’s size limits even for astral text.
// Concatenating the code spans and blocks without separators restores exact JSON.
function* codeBlocks(json: string) {
  let spans: ReturnType<typeof rich>[] = [], span = "";
  for (const char of json) {
    if (span.length + char.length > 1800) {
      spans.push(rich(span));
      span = "";
      if (spans.length === 32) {
        yield {object: "block", type: "code", code: {language: "json", rich_text: spans}};
        spans = [];
      }
    }
    span += char;
  }
  if (span) spans.push(rich(span));
  if (spans.length) yield {object: "block", type: "code", code: {language: "json", rich_text: spans}};
}
export async function prepareNotionWrite(env: Env, send: typeof fetch, requestId: string, brief: object) {
  const api = client(env, send);
  checkPage(await api<Page>("pages/" + WRITE_PARENT), WRITE_PARENT, false);
  async function child(role: string) {
    const page = await api<Page>("pages", "POST", {
      parent: {page_id: WRITE_PARENT},
      properties: {title: {type: "title", title: [rich("ACC " + role + " " + requestId)]}},
    });
    checkPage(page, page.id, true);
    return page.id;
  }
  const briefId = await child("brief");
  const resultId = await child("result");
  if (resultId === briefId) throw Error("Notion returned the same page for both roles.");
  const json = JSON.stringify(brief);
  for (const block of codeBlocks(json)) {
    await api("blocks/" + briefId + "/children", "PATCH", {children: [block]});
  }
  return {kind: "write_sample", transport: PRIVATE_WRITE, request_id: requestId,
    brief_page_id: briefId, result_page_id: resultId,
    brief_bytes: Buffer.byteLength(json), brief_sha256: createHash("sha256").update(json).digest("hex")};
}

// Raw JSON inside the completion marker. Null means the result page is still pending.
export async function readNotionDocument(env: Env, send: typeof fetch, requestId: string, resultId: string) {
  if (!pageId.test(resultId)) throw Error("Invalid stored Notion result page ID.");
  const api = client(env, send);
  checkPage(await api<Page>("pages/" + resultId), resultId, true);
  const blocks: Block[] = [];
  const seen = new Set<string>();
  let cursor = "";
  do {
    const page = await api<{results: Block[]; has_more: boolean; next_cursor: string | null}>(
      "blocks/" + resultId + "/children?page_size=100" + (cursor ? "&start_cursor=" + encodeURIComponent(cursor) : ""));
    blocks.push(...page.results);
    cursor = page.next_cursor || "";
    if (page.has_more !== Boolean(cursor) || cursor && seen.has(cursor)) throw Error("Incomplete Notion pagination. Check again.");
    seen.add(cursor);
  } while (cursor);
  return completedResult(blocks, requestId);
}

export async function readNotionWrite(env: Env, send: typeof fetch, requestId: string, resultId: string) {
  const json = await readNotionDocument(env, send, requestId, resultId);
  if (json === null) return null;
  const issue = parseWriteSample(json);
  if (!issue?.rawV3 || issue.rawV3.request_id !== requestId) throw Error("Completed Notion result has invalid JSON, version or request ID. Check the result page.");
  return issue;
}
