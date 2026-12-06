import { setTimeout as pause } from "node:timers/promises";
import type { DB } from "./db";
import { get, getSetting, run, setSetting } from "./sql";
import { CALENDAR_DATABASE_ID, SEED_PAGES, VOICE_PAGE_ID, WRITING_PAGE_ID } from "./seed";
import { normalizeNotionId } from "./knowledge";
import { WRITE_PARENT } from "./notion-write";
import { containsSecret, REDACTED_CREDENTIAL } from "./credential-screen";

type Rich = { plain_text: string }[];
type Ref = { id: string; database: boolean; container?: string };
type Node = Ref & { role: string; root: string; parent: string; title: string; url: string; edited: string; children: Ref[]; voice_format?: 1; checked?: string };
type Graph = Record<string, Node>;
type Property = { title?: Rich; rich_text?: Rich; select?: { name: string } };
type Page = { object?: string; parent?: Record<string, string>; data_sources?: { id: string; name: string }[]; title?: Rich; properties?: Record<string, Property>; url?: string; last_edited_time?: string; archived?: boolean; in_trash?: boolean; id: string };
type Block = { id: string; type: string; has_children?: boolean; archived?: boolean; in_trash?: boolean } & Record<string, unknown>;
const graphKey = "notion_sync_graph_v1";
const workspaceRootsKey = "notion_workspace_roots_v1";
const BODY_RECHECK_MS=24*60*60_000;
const BODY_RECHECK_COUNT=12;
const rich = (value?: Rich) => (value || []).map(part => part.plain_text).join("");
const configLines = (value:string) => value.split("\n").map(line=>line.trim()).filter(Boolean);
const operational = (id:string,title="") => id===WRITE_PARENT || id===CALENDAR_DATABASE_ID ||
  /^ACC\s+(?:(?:brief|result)\s+[0-9a-f]{8}-[0-9a-f-]{27}|(?:private\s+)?(?:writer|writing)\s+transport\b)/i.test(title.trim());

function pageTitle(page:Page) {
  return rich(page.title || Object.values(page.properties || {}).find(p=>p.title)?.title);
}

function explicitRoots(config:string) {
  return configLines(config).filter(line=>line!=="*").map(line=>normalizeNotionId(line).toLowerCase()).filter(id=>!operational(id));
}

export function approvedRoots(db: DB) {
  const config=getSetting(db,"notion_allowlist");
  const roots=new Set<string>();
  for (const line of configLines(config)) {
    if (line==="*") {
      for (const id of JSON.parse(getSetting(db,workspaceRootsKey)||"[]") as string[]) if(!operational(id)) roots.add(id);
      continue;
    }
    try {
      const id=normalizeNotionId(line).toLowerCase();
      if(!operational(id)) roots.add(id);
    } catch { /* Invalid old configuration is reported by sync. */ }
  }
  return roots;
}

export function knowledgeIndex(db: DB) {
  const roots = approvedRoots(db);
  const snapshot = getSetting(db, graphKey);
  const graph: Graph = JSON.parse(snapshot || "{}");
  return {
    roots, graph, eligible(id: string) {
      if (operational(id)) return false;
      if (!snapshot) return roots.has(id);
      const node=graph[id];
      const seen=new Set<string>();
      for(let ancestor:string|undefined=id;ancestor&&!seen.has(ancestor);ancestor=graph[ancestor]?.parent) {
        if(operational(ancestor,graph[ancestor]?.title)) return false;
        seen.add(ancestor);
      }
      return Boolean(node && roots.has(node.root) && !node.database && !operational(node.root,graph[node.root]?.title));
    }
  };
}

class NotionError extends Error {
  constructor(readonly status: number) { super("Notion returned HTTP " + status); }
}

function unavailable(error:unknown) {
  return error instanceof NotionError && (error.status===403 || error.status===404);
}

export async function syncTree(db: DB, token: string, fetchImpl: typeof fetch, now: Date) {
  const started=Date.now();
  const config = getSetting(db, "notion_allowlist");
  const previous = getSetting(db, graphKey);
  const previousSync = getSetting(db,"notion_last_success");
  const workspace=configLines(config).includes("*");
  const old: Graph = JSON.parse(previous || "{}");
  const graph: Graph = {};
  const bodies = new Map<string, string>();
  const roots = new Set(explicitRoots(config));
  const explicit=new Set(roots);
  const bodyTimes=new Map(db.prepare("SELECT notion_id,synced_at FROM knowledge_pages WHERE synced_at IS NOT NULL").all().map(row=>[String(row.notion_id),String(row.synced_at)]));
  const recheck=new Set(Object.values(old).filter(node=>!node.database && !node.children.length && !explicit.has(node.id))
    .map(node=>({id:node.id,at:Date.parse(node.checked || bodyTimes.get(node.id) || "") || 0}))
    .filter(node=>now.getTime()-node.at>=BODY_RECHECK_MS).sort((a,b)=>a.at-b.at).slice(0,BODY_RECHECK_COUNT).map(node=>node.id));
  async function request<T>(path: string, body?: object): Promise<T> {
    for (let attempt = 0;;attempt++) {
      const response = await fetchImpl("https://api.notion.com/v1" + path, {
        method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(30000),
        headers: { Authorization: "Bearer " + token, "Notion-Version": "2025-09-03", "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {})
      });
      if ([429,529].includes(response.status) && attempt < 6) {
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
  const known=new Map<string,Page>();
  const inaccessible=new Set<string>();
  const databaseIds=new Set<string>();
  const parentId=(page:Page) => {
    const value=page.parent?.[page.parent.type];
    return typeof value==="string" ? normalizeNotionId(value).toLowerCase() : "";
  };
  async function metadata(id:string,kind:string) {
    if (known.has(id)) return known.get(id);
    if (inaccessible.has(id)) return;
    const endpoints:Record<string,string>={page_id:"pages",database_id:"databases",data_source_id:"data_sources",block_id:"blocks"};
    const endpoint=endpoints[kind];
    if (!endpoint) return;
    try {
      const page=await request<Page>("/"+endpoint+"/"+id);
      known.set(id,page);
      return page;
    } catch(error) {
      if (unavailable(error)) {inaccessible.add(id);return;}
      throw error;
    }
  }
  async function ancestry(page:Page) {
    const seen=new Set<string>();
    const parents:string[]=[];
    let node:Page|undefined=page;
    while(node) {
      const id=normalizeNotionId(node.id).toLowerCase();
      if (seen.has(id)) throw new Error("Cyclic Notion ancestry");
      seen.add(id);
      const title=pageTitle(node);
      if(operational(id,title) || containsSecret(title) || containsSecret(node.url || "") || node.archived || node.in_trash) return null;
      const parent=parentId(node);
      if(!parent) break;
      if(operational(parent)) return null;
      node=await metadata(parent,node.parent?.type || "");
      if (node) parents.push(parent);
    }
    return parents;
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
  const resolved:string[]=[];
  const workspacePages=new Set<string>();
  if (workspace) {
    const searchable=new Set<string>();
    for await(const item of items<Page>("/search",true)) {
      const id=normalizeNotionId(item.id).toLowerCase();
      known.set(id,item);
      if(item.object==="page") searchable.add(id);
      if(item.object==="data_source" && item.parent?.type==="database_id") databaseIds.add(parentId(item));
    }
    for(const id of databaseIds) {
      if(!id || operational(id)) continue;
      if(await metadata(id,"database_id")) searchable.add(id);
    }
    // The search index can temporarily omit a still-accessible shared root.
    for (const id of JSON.parse(getSetting(db,workspaceRootsKey)||"[]") as string[]) {
      if (searchable.has(id) || operational(id)) continue;
      const database=Boolean(old[id]?.database);
      if (await metadata(id,database ? "database_id" : "page_id")) {
        searchable.add(id);
        if (database) databaseIds.add(id);
      }
    }
    for(const id of searchable) {
      const page=known.get(id)!;
      const parents=await ancestry(page);
      if (!parents) continue;
      workspacePages.add(id);
      if (parents.some(parent=>searchable.has(parent))) continue;
      resolved.push(id);
      roots.add(id);
    }
  }
  async function readBlocks(id: string, children: Ref[], parts: string[] | undefined, seen: Set<string>, preserveVoiceStructure: boolean) {
    if (seen.has(id)) throw new Error("Cyclic block tree");
    seen.add(id);
    for await (const block of items<Block>("/blocks/" + id + "/children")) {
      if (block.archived || block.in_trash) continue;
      if (block.type === "child_page" || block.type === "child_database") {
        children.push({ container: id, id: normalizeNotionId(block.id).toLowerCase(), database: block.type === "child_database" });
        continue;
      }
      const data = block[block.type] as { rich_text?: Rich; cells?: Rich[]; caption?: Rich } | undefined;
      if (parts) {
        const text = [rich(data?.rich_text), rich(data?.caption), data?.cells?.map(rich).join(" | ")].filter(Boolean).join("\n");
        if (text) {
          const heading = preserveVoiceStructure && /^heading_([1-3])$/u.exec(block.type);
          if (heading) parts.push(`${"#".repeat(Number(heading[1]))} ${text}`);
          else if (preserveVoiceStructure && block.type === "code") {
            const copy = rich(data?.rich_text);
            const fence = "`".repeat(Math.max(3, ...[...copy.matchAll(/`+/gu)].map(match=>match[0].length+1)));
            if (copy) parts.push(`${fence}\n${copy}\n${fence}`);
            if (rich(data?.caption)) parts.push(rich(data?.caption));
          } else parts.push(text);
        }
      }
      // A synced-block reference may point outside the approved hierarchy.
      if (block.has_children && block.type !== "link_to_page" && !(block.type === "synced_block" && (data as { synced_from?: unknown })?.synced_from))
        await readBlocks(block.id, children, parts, seen, preserveVoiceStructure);
    }
  }
  async function visit(ref: Ref, root: string, parent: string, supplied?: Page) {
    const { id } = ref;
    if (graph[id] || operational(id) || (parent && roots.has(id))) return;
    let database = ref.database;
    let page = supplied;
    if (!page) {
      try { page = await request<Page>((database ? "/databases/" : "/pages/") + id); }
      catch (error) {
        if (!parent && !database && error instanceof NotionError && [400,404].includes(error.status)) {
          database=true;
          try {page=await request<Page>("/databases/"+id);}
          catch (fallback) {if (!unavailable(fallback)) throw fallback;}
        } else if (!unavailable(error)) throw error;
        if (!page) {inaccessible.add(id);return;}
      }
    }
    const actualParent = parentId(page);
    if (ref.container && actualParent && actualParent !== ref.container) return;
    const title=pageTitle(page) || "Untitled";
    if (page.archived || page.in_trash || operational(id,title) || containsSecret(title) ||
        containsSecret(page.url || "") || !parent && !await ancestry({...page,id})) return;
    const props = Object.values(page.properties || {});
    const category = page.properties?.["Evidence type"]?.select?.name?.toLowerCase() || "";
    const role = ["writing guidance", "documented founder experience", "external knowledge"].includes(category)
      ? category : sourceRole(id)==="writing guidance" || graph[parent]?.role==="writing guidance" ? "writing guidance" : sourceRole(root);
    const node: Node = {
      role, id, database, root, parent, title,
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
    const cached = get(db, "SELECT body FROM knowledge_pages WHERE notion_id=?", [id]);
    const voicePage = id===VOICE_PAGE_ID;
    const voiceNeedsStructure = voicePage && old[id]?.voice_format!==1;
    if (voicePage) node.voice_format=1;
    const unchanged=node.edited && old[id]?.edited===node.edited && cached && !voiceNeedsStructure;
    const knownContainer=roots.has(id) || Boolean(old[id]?.children.length);
    if (unchanged && !knownContainer && !recheck.has(id)) {
      node.checked=old[id].checked || bodyTimes.get(id);
    } else {
      const parts = props.map(p => rich(p.rich_text)).filter(Boolean);
      try { await readBlocks(id, node.children, parts, new Set(), voicePage); }
      catch (error) {
        if (!unavailable(error)) throw error;
        inaccessible.add(id);
        delete graph[id];
        return;
      }
      const body=parts.join("\n");
      const safe=containsSecret(body) ? REDACTED_CREDENTIAL : body;
      node.checked=now.toISOString();
      if (!cached || cached.body!==safe || !unchanged) bodies.set(id,safe);
    }
    for (const child of node.children) await visit(child, root, id);
  }
  for (const id of roots) await visit({ id, database: old[id]?.database || databaseIds.has(id) }, id, "", known.get(id));
  // Search can surface a shared descendant whose parent doesn't list it as a child.
  // Retain that directly shared page without assigning an unverified hierarchy.
  for (const id of workspacePages) if (!graph[id]) {
    await visit({id,database:databaseIds.has(id)},id,"",known.get(id));
    if (graph[id] && !resolved.includes(id)) resolved.push(id);
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    if (getSetting(db, "notion_allowlist") !== config || getSetting(db, graphKey) !== previous || getSetting(db,"notion_last_success")!==previousSync) throw new Error("Knowledge configuration or snapshot changed during sync");
    for (const [id, body] of bodies) {
      const node = graph[id];
      const kind = SEED_PAGES.find(p => p.notionId === id)?.kind || "note";
      run(db, `INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,?,?,?,?)
        ON CONFLICT(notion_id) DO UPDATE SET title=excluded.title,url=excluded.url,body=excluded.body,synced_at=excluded.synced_at`,
        [id, node.title, node.url, kind, body, now.toISOString()]);
    }
    for (const node of Object.values(graph)) {
      if (!node.database && !bodies.has(node.id)) run(db,"UPDATE knowledge_pages SET title=?,url=? WHERE notion_id=? AND (title<>? OR url<>?)",[node.title,node.url,node.id,node.title,node.url]);
    }
    setSetting(db, graphKey, JSON.stringify(graph));
    setSetting(db, workspaceRootsKey, JSON.stringify(resolved));
    setSetting(db, "notion_last_success", new Date(now.getTime()+Math.max(0,Date.now()-started)).toISOString());
    setSetting(db, "notion_synced_scope", config);
    const unavailableRoots=[...explicit].filter(id=>inaccessible.has(id)).length;
    setSetting(db,"notion_unavailable_roots",String(unavailableRoots));
    setSetting(db, "notion_notes_status", unavailableRoots ? "partial" : "ok");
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
