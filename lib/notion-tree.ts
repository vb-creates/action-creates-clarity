import { setTimeout as pause } from "node:timers/promises";
import type { DB } from "./db";
import { get, getSetting, run, setSetting } from "./sql";
import { CALENDAR_DATABASE_ID, SEED_PAGES, VOICE_PAGE_ID, WRITING_PAGE_ID } from "./seed";
import { normalizeNotionId } from "./knowledge";

type Rich = { plain_text: string }[];
type Ref = { id: string; database: boolean; container?: string };
type Node = Ref & { role: string; root: string; parent: string; title: string; url: string; edited: string; children: Ref[] };
type Graph = Record<string, Node>;
type Property = { title?: Rich; rich_text?: Rich; select?: { name: string } };
type Page = { parent?: Record<string, string>; data_sources?: { id: string; name: string }[]; title?: Rich; properties?: Record<string, Property>; url?: string; last_edited_time?: string; archived?: boolean; in_trash?: boolean; id: string };
type Block = { id: string; type: string; has_children?: boolean; archived?: boolean } & Record<string, unknown>;
const graphKey = "notion_sync_graph_v1";
const rich = (value?: Rich) => (value || []).map(part => part.plain_text).join("");

export function approvedRoots(db: DB) {
  const roots = new Set<string>();
  for (const line of getSetting(db, "notion_allowlist").split("\n").filter(Boolean)) {
    const match = line.match(/[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i);
    if (!match) continue;
    const id = normalizeNotionId(match[0]).toLowerCase();
    if (id !== CALENDAR_DATABASE_ID) roots.add(id);
  }
  return roots;
}

export function knowledgeIndex(db: DB) {
  const roots = approvedRoots(db);
  const snapshot = getSetting(db, graphKey);
  const graph: Graph = JSON.parse(snapshot || "{}");
  return {
    roots, graph, eligible(id: string) {
      return snapshot ? Boolean(graph[id] && roots.has(graph[id].root) && !graph[id].database) : roots.has(id);
    }
  };
}

class NotionError extends Error {
  constructor(readonly status: number) { super("Notion returned HTTP " + status); }
}

export async function syncTree(db: DB, token: string, fetchImpl: typeof fetch, now: Date) {
  const config = getSetting(db, "notion_allowlist");
  const previous = getSetting(db, graphKey);
  for (const line of config.split("\n").filter(Boolean)) normalizeNotionId(line);
  const old: Graph = JSON.parse(previous || "{}");
  const graph: Graph = {};
  const bodies = new Map<string, string>();
  const roots = approvedRoots(db);
  async function request<T>(path: string, body?: object): Promise<T> {
    for (let attempt = 0;;attempt++) {
      const response = await fetchImpl("https://api.notion.com/v1" + path, {
        method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { Authorization: "Bearer " + token, "Notion-Version": "2025-09-03", "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      if (response.status === 429 && attempt < 3) {
        const seconds = Number(response.headers.get("retry-after") || "1");
        if (Number.isFinite(seconds) && seconds >= 0 && seconds <= 60) {
          await pause(seconds * 1000);
          continue;
        }
      }
      if (!response.ok) throw new NotionError(response.status);
      return response.json();
    }
  }
  async function* items<T>(path: string, query = false) {
    let cursor = "";
    const seen = new Set<string>();
    do {
      const params = { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) };
      const response: { results: T[]; has_more?: boolean; next_cursor?: string } = query
        ? await request(path, params) : await request(path + "?page_size=100" + (cursor ? "&start_cursor=" + encodeURIComponent(cursor) : ""));
      if (!Array.isArray(response.results)) throw new Error("Missing Notion results");
      yield* response.results;
      if (!response.has_more) return;
      cursor = response.next_cursor || "";
      if (!cursor || seen.has(cursor)) throw new Error("Invalid Notion cursor");
      seen.add(cursor);
    } while (cursor);
  }
  async function readBlocks(id: string, children: Ref[], parts: string[], seen: Set<string>) {
    if (seen.has(id)) throw new Error("Cyclic block tree");
    seen.add(id);
    for await (const block of items<Block>("/blocks/" + id + "/children")) {
      if (block.archived) continue;
      if (block.type === "child_page" || block.type === "child_database") {
        children.push({ container: id, id: normalizeNotionId(block.id).toLowerCase(), database: block.type === "child_database" });
        continue;
      }
      const data = block[block.type] as { rich_text?: Rich; cells?: Rich[]; caption?: Rich } | undefined;
      const text = [rich(data?.rich_text), rich(data?.caption), data?.cells?.map(rich).join(" | ")].filter(Boolean).join("\n");
      if (text) parts.push(text);
      // A synced-block reference may point outside the approved hierarchy.
      if (block.has_children && block.type !== "link_to_page" && !(block.type === "synced_block" && (data as { synced_from?: unknown })?.synced_from))
        await readBlocks(block.id, children, parts, seen);
    }
  }
  async function visit(ref: Ref, root: string, parent: string, supplied?: Page) {
    const { id } = ref;
    if (graph[id] || id === CALENDAR_DATABASE_ID || (parent && roots.has(id))) return;
    let database = ref.database;
    let page = supplied;
    if (!page) {
      try { page = await request<Page>((database ? "/databases/" : "/pages/") + id); }
      catch (error) {
        if (parent || database || !(error instanceof NotionError) || ![400, 404].includes(error.status)) throw error;
        page = await request<Page>("/databases/" + id);
        database = true;
      }
    }
    const actualParent = page.parent?.[page.parent.type];
    if (ref.container && typeof actualParent === "string" && normalizeNotionId(actualParent).toLowerCase() !== ref.container) return;
    if (page.archived || page.in_trash) return;
    const props = Object.values(page.properties || {});
    const category = page.properties?.["Evidence type"]?.select?.name?.toLowerCase() || "";
    const role = ["writing guidance", "documented founder experience", "external knowledge"].includes(category)
      ? category : sourceRole(root);
    const node: Node = {
      role, id, database, root, parent, title: rich(page.title || props.find(p => p.title)?.title) || "Untitled",
      url: page.url || "https://www.notion.so/" + id.replaceAll("-", ""), edited: page.last_edited_time || "", children: []
    };
    graph[id] = node;
    if (database) {
      if (!Array.isArray(page.data_sources)) throw new Error("Missing Notion database sources");
      for (const source of page.data_sources) {
        const sourceId = normalizeNotionId(source.id).toLowerCase();
        for await (const entry of items<Page>("/data_sources/" + sourceId + "/query", true)) {
          const child = { container: sourceId, id: normalizeNotionId(entry.id).toLowerCase(), database: false };
          node.children.push(child);
          await visit(child, root, id, entry);
        }
      }
      return;
    }
    if (node.edited && old[id]?.edited === node.edited && get(db, "SELECT 1 FROM knowledge_pages WHERE notion_id=?", [id])) {
      node.children = old[id].children;
    } else {
      const parts = props.map(p => rich(p.rich_text)).filter(Boolean);
      await readBlocks(id, node.children, parts, new Set());
      bodies.set(id, parts.join("\n"));
    }
    for (const child of node.children) await visit(child, root, id);
  }
  for (const id of roots) await visit({ id, database: old[id]?.database || false }, id, "");
  db.exec("BEGIN IMMEDIATE");
  try {
    if (getSetting(db, "notion_allowlist") !== config || getSetting(db, graphKey) !== previous) throw new Error("Knowledge configuration or snapshot changed during sync");
    for (const [id, body] of bodies) {
      const node = graph[id];
      const kind = SEED_PAGES.find(p => p.notionId === id)?.kind || "note";
      run(db, `INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(notion_id) DO UPDATE SET title=excluded.title,url=excluded.url,body=excluded.body,synced_at=excluded.synced_at`,
        [id, node.title, node.url, kind, body, now.toISOString()]);
    }
    setSetting(db, graphKey, JSON.stringify(graph));
    setSetting(db, "notion_last_success", now.toISOString());
    setSetting(db, "notion_notes_status", "ok");
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return Object.values(graph).filter(n => !n.database).length;
}

export function sourceRole(root: string) {
  return [VOICE_PAGE_ID, WRITING_PAGE_ID].includes(root) ? "writing guidance" : "external knowledge";
}

export function knowledgePageCount(db: DB) {
  const index = knowledgeIndex(db);
  return db.prepare("SELECT notion_id FROM knowledge_pages WHERE synced_at IS NOT NULL").all().filter(p => index.eligible(String(p.notion_id))).length;
}
