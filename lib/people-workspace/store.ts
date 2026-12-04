import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import type { DB } from "../db";
import { all, getSetting, str } from "../sql";
import { peopleBoard } from "../people-flow";
import { blockedAccounts, excludedAccounts, skippedPostIds } from "../taste";
import { discoveryWindowKind, generatedBeforeReset } from "../discovery";
import { readPool, type PoolFile } from "../network5";
import { isVbAccount } from "../text";
import type { PersonEvent, PersonView, Stage, NextKind, Candidate } from "./types";
export function readWorkspace<T>(read: (db: DB) => T): T {
    const db = new DatabaseSync(process.env.ACC_DB_PATH?.trim() || path.join(process.cwd(), "data", "acc.sqlite"), { readOnly: true });
    try {
        db.exec("PRAGMA query_only=ON; BEGIN");
        return read(db);
    }
    finally {
        db.close();
    }
}
function object(text: unknown): Record<string, unknown> {
    try {
        const value = JSON.parse(str(text));
        return value && typeof value === "object" ? value : {};
    }
    catch {
        return {};
    }
}
// Keep source tables distinguishable. Insights use people_history only, whose rows
// are explicit UI confirmations. Imported exchanges and chats remain in the timeline.
export function peopleSnapshot(db: DB): PersonView[] {
    const flow = new Map(all(db, "SELECT * FROM people_flow").map(row => [Number(row.person_id), row]));
    const cadence = new Map(all(db, "SELECT * FROM cadence").map(row => [Number(row.person_id), row]));
    const archived = getSetting(db, "people_cadence_archived") === "1";
    const visible = new Set(Object.values(peopleBoard(db).flow).flat().map(p => p.id));
    const blocked = blockedAccounts(db);
    const events = all(db, "SELECT * FROM people_history ORDER BY at, id");
    const chats = all(db, "SELECT * FROM x_chats").map(row => ({ queue: str(row.queue), payload: object(row.payload) }));
    const interactions = all(db, "SELECT id, person_id, kind, body, created_at FROM interactions ORDER BY created_at, id");
    const exchange = all(db, "SELECT * FROM cadence_exchanges ORDER BY exchange_date, id");
    const stops = all(db, "SELECT username, user_id FROM network_actions WHERE action='n5_not_fit'");
    const stopHandles = new Set(stops.map(row => str(row.username).replace(/^@/, "").toLowerCase()));
    const stopIds = new Set(stops.map(row => str(row.user_id)).filter(Boolean));
    return all(db, "SELECT * FROM people ORDER BY id").filter(row => !isVbAccount(str(row.handle), str(row.x_user_id))).map(row => {
        const id = Number(row.id), handle = str(row.handle).replace(/^@/, "");
        const f = flow.get(id), c = cadence.get(id);
        const matchingChats = chats.filter(item => {
            const participant = item.payload.participant as {
                username?: string;
                id?: string;
            } | undefined;
            return participant && (participant.username?.replace(/^@/, "").toLowerCase() === handle.toLowerCase() || Boolean(row.x_user_id && participant.id === row.x_user_id));
        });
        const chat = matchingChats.sort((a, b) => str(b.payload.last_message_at).localeCompare(str(a.payload.last_message_at)))[0];
        const blockedPerson = blocked.handles.has(handle.toLowerCase()) || blocked.ids.has(str(row.x_user_id)) ||
            stopHandles.has(handle.toLowerCase()) || stopIds.has(str(row.x_user_id)) || c?.status === "opt_out" || object(c?.feed_dm).do_not_engage === true || row.status === "opt_out";
        const stageByQueue: Record<string, Stage> = { to_reply: "new", waiting: "engaging", keep: "talking", dm_review: "dm_sent", in_conversation: "in_dms", dormant: "dormant" };
        let stage: Stage = f ? stageByQueue[str(f.queue)] || "historical" : "historical";
        if (!f && chat)
            stage = chat.queue === "in_conversation" ? "in_dms" : "dormant";
        if (!f && !chat && c)
            stage = c.status === "subscribed" ? "won" : c.status === "invited" ? "asked" : c.status === "dormant" ? "dormant" : "historical";
        if (c?.status === "dormant" && !f)
            stage = "dormant";
        if (c && ["subscribed", "invited", "dormant"].includes(str(c.status)))
            stage = c.status === "subscribed" ? "won" : c.status === "invited" ? "asked" : "dormant";
        if (blockedPerson)
            stage = "opted_out";
        // A stored historical cadence is insufficient to enter the working queue.
        const queued = !["won", "asked", "dormant", "opted_out"].includes(stage) && !blockedPerson && visible.has(id) && ["to_reply", "keep", "dm_review"].includes(str(f?.queue));
        const next: NextKind = queued ? (f?.queue === "dm_review" ? "dm1" : "reply") : stage === "in_dms" ? "chat" : stage === "engaging" ? "wait" : "none";
        const history: PersonEvent[] = events.filter(e => Number(e.person_id) === id).map(e => ({ id: Number(e.id), personId: id, kind: str(e.action) as PersonEvent["kind"], text: str(e.text), draftText: "", url: "", at: str(e.at) }));
        const messages: PersonEvent[] = matchingChats.flatMap(item => Array.isArray(item.payload.messages) ? item.payload.messages : []).map((message, i) => {
            const m = message as Record<string, unknown>;
            return { id: -1000000 - i, personId: id, kind: "note", text: `Chat · ${m.sender === "vb" ? "You" : "They"}: ${str(m.text)}`, draftText: "", url: "", at: str(m.created_at) };
        });
        const exchanges: PersonEvent[] = exchange.filter(e => Number(e.person_id) === id).map(e => ({ id: -Number(e.id), personId: id, kind: "note", text: `Imported ${str(e.kind)} · ${e.side === "vb" ? "You" : "They"}: ${str(e.note)}`, draftText: "", url: str(e.link), at: str(e.exchange_date) }));
        const manual: PersonEvent[] = interactions.filter(event => Number(event.person_id) === id).map(event => ({
            id: -2000000 - Number(event.id), personId: id, kind: "note",
            text: "Logged " + str(event.kind) + ": " + str(event.body), draftText: "", url: "", at: str(event.created_at)
        }));
        const timeline = [...history, ...exchanges, ...messages, ...manual].sort((a, b) => a.at.localeCompare(b.at));
        const publicTouches = history.filter(e => e.kind === "i_replied").length;
        return {
            id, handle, name: str(row.name), xUserId: str(row.x_user_id), avatarUrl: str(f?.avatar_url), note: [str(row.notes), str(row.about)].filter(Boolean).join("\n"), createdAt: str(row.created_at),
            state: { stage, next, due: null, publicTouches, dmsSent: history.filter(e => e.kind === "dm_sent" || e.kind === "vb_dm").length, theyRepliedPublic: history.some(e => e.kind === "they_replied"), theyDmed: history.some(e => e.kind === "they_dmed"), topicTouched: false,
                lastActivityAt: timeline.at(-1)?.at || null, reason: blockedPerson ? "Safety block or opt-out recorded." : queued ? (f?.queue === "dm_review" ? "Review the saved DM context." : "A post is in your existing working queue.") : archived && !f && !chat ? "Historical cadence is archived." : stage === "historical" ? "Historical contact. No active queue membership." : "Showing the recorded relationship state." },
            openTarget: f && str(f.post_id) && str(f.post_text) ? { id, personId: id, url: str(f.post_url), tweetId: str(f.post_id), text: str(f.post_text), status: "open" as const, draft: "", aiDrafts: [], createdAt: str(f.post_created_at) } : null,
            events: timeline,
        };
    });
}
export function queuedPeople(people: PersonView[]): PersonView[] { return people.filter(p => ["reply", "dm1", "dm2", "ask"].includes(p.state.next)); }
export function cachedDiscoveryPool(root = process.cwd()): PoolFile | null {
    const localFile = path.join(root, "data", "import", "feed", "network5_pool.json");
    const checkedOut = readPool(path.join(root, "data", "sync-repo"), root);
    try {
        const local = JSON.parse(fs.readFileSync(localFile, "utf8")) as PoolFile;
        if (Array.isArray(local.pool) && (!checkedOut || Date.parse(local.generated_at) >= Date.parse(checkedOut.generated_at))) return local;
    } catch { /* An older valid feed may still be available. */ }
    return checkedOut;
}
export function discoverSnapshot(db: DB, pool: PoolFile | null = cachedDiscoveryPool(), now = new Date(), people = peopleSnapshot(db)): Candidate[] {
    if (!pool || !Array.isArray(pool.pool))
        return [];
    if (generatedBeforeReset(db, pool.generated_at || ""))
        return [];
    // Discovery displays cached source data. It never accepts, advances or fetches.
    const known = people.filter(person => person.state.stage !== "historical" || person.events.length > 0);
    const relationships = new Set(known.map(person => person.handle.toLowerCase()));
    const relationshipIds = new Set(known.map(person => person.xUserId).filter(Boolean));
    const blocked = blockedAccounts(db), excluded = excludedAccounts(db), skipped = skippedPostIds(db);
    const seen = new Set<string>(), pillars = new Map<string, number>();
    const stamp = pool.generated_at || "";
    if (!stamp || !Number.isFinite(Date.parse(stamp)) || Date.parse(stamp) > now.getTime())
        return [];
    const batch = all(db, "SELECT payload FROM network_picks");
    const recommended = new Set([...batch.map(r => str((object(r.payload).recent_post as {
            id?: string;
        } | undefined)?.id)), ...all(db, "SELECT source_post_id FROM network_actions").map(r => str(r.source_post_id))]);
    return pool.pool.flatMap((p, i) => {
        if (!p || typeof p.username !== "string") return [];
        const h = p.username.replace(/^@/, "").toLowerCase(), post = p.recent_post;
        if (!["yourself", "audience", "business"].includes(p.pillar || ""))
            return [];
        if (!post || !/^\d+$/.test(post.id) || !post.text?.trim() || !/^https:\/\/(?:www\.)?(?:x|twitter)\.com\//.test(post.url || ""))
            return [];
        if (Date.parse(post.created_at) > now.getTime())
            return [];
        if (discoveryWindowKind(post.created_at, stamp) !== "keep" || discoveryWindowKind(post.created_at, now.toISOString()) !== "keep")
            return [];
        if (isVbAccount(h, p.user_id) || relationships.has(h) || relationshipIds.has(p.user_id) || seen.has(h) || blocked.handles.has(h) || blocked.ids.has(p.user_id) || excluded.handles.has(h) || excluded.ids.has(p.user_id) || skipped.has(post.id) || recommended.has(post.id))
            return [];
        if ((pillars.get(p.pillar!) || 0) >= 10 || seen.size >= 30)
            return [];
        seen.add(h);
        pillars.set(p.pillar!, (pillars.get(p.pillar!) || 0) + 1);
        return [{ id: i + 1, tweetId: post.id, url: post.url, text: post.text, handle: p.username, name: p.name, xUserId: p.user_id, avatarUrl: p.avatar_url || "", followers: p.followers, likes: post.metrics?.likes ?? null, replies: post.metrics?.replies ?? null, reposts: post.metrics?.reposts ?? null, postedAt: post.created_at, topic: p.pillar!, score: p.score, reasons: [p.why_match || "", ...(Array.isArray(p.reasons) ? p.reasons : [])].filter(Boolean), status: "new" as const, foundAt: stamp }];
    });
}
export function workspaceCounts(db: DB) {
    const people = peopleSnapshot(db);
    return { queue: queuedPeople(people).length, people: people.length, discover: discoverSnapshot(db, cachedDiscoveryPool(), new Date(), people).length };
}
