import { dmComposeUrl, stageLabel, statusLabel, type CadenceStatus } from "./cadence";
import { ensurePersonDrafts, listAssets, listCadenceNotes, loadCadence, shownAsset } from "./cadence-store";
import type { DB } from "./db";
import { listOpenDrafts, replyStarters } from "./feed-draft";
import { listLocalEvents } from "./acc-sync";
import { istDate } from "./ist";
import { applyLocalQueue, bareHandle as actHandle, normalizeAct, toReplySurfaced, type LocalAct, type ToReplySuggestion } from "./local-queue";
import { activePublicReturn } from "./public-return";
import { bareHandle, cardLead, daysSince, draftLabel, httpsLink, prefilledUrl, QUEUE_KEYS, readReplyTarget, statusUrl, type LeadPart, type LinkHost, type QueueKey, type ReplyTarget } from "./queues";
import { all, str } from "./sql";

export type NetworkingPerson = {
  id: number;
  name: string;
  handle: string;
  xUserId: string;
  status: CadenceStatus;
  statusText: string;
  stageText: string;
  stage: string;
  day1Sent: boolean;
  day4Sent: boolean;
  postUrl: string;
  primaryHref: string;
  primaryLabel: string;
  draft: string;
  showCopy: boolean;
  drafts: Array<{ id: number; text: string; href: string; label: string; postUrl: string; style: string; showCopy: boolean }>;
  starters: Array<{ key: string; label: string; starter: string }>;
  newsletterOn: boolean;
};

const FILTERS = new Set(["engaging", "day1", "day4", "active", "in_conversation", "invited", "subscribed", "dormant", "opt_out"]);

export function listNetworking(db: DB, filter = ""): NetworkingPerson[] {
  const rows = all(
    db,
    `SELECT cadence.person_id, people.name, people.handle, people.x_user_id
     FROM cadence JOIN people ON people.id = cadence.person_id
     ORDER BY cadence.last_reply_at DESC, people.handle`,
  );
  const people = rows.map((row) => buildNetworking(db, Number(row.person_id), str(row.name), str(row.handle), str(row.x_user_id))).filter((person): person is NetworkingPerson => Boolean(person));
  if (!filter || !FILTERS.has(filter)) return people;
  return people.filter((person) => matchesFilter(person, filter));
}

export function networkingPerson(db: DB, personId: number): NetworkingPerson | null {
  const row = all(
    db,
    `SELECT people.name, people.handle, people.x_user_id
     FROM cadence JOIN people ON people.id = cadence.person_id
     WHERE cadence.person_id = ?`,
    [personId],
  )[0];
  if (!row) return null;
  return buildNetworking(db, personId, str(row.name), str(row.handle), str(row.x_user_id));
}

export type EngageDraft = {
  id: number;
  text: string;
  href: string;
  prefilled: string;
  label: string;
  placeholder: boolean;
  postUrl: string;
  kind: string;
  tweetId: string;
};

export type EngageCard = {
  id: number;
  name: string;
  handle: string;
  reason: string;
  source: string;
  nudge: string;
  lastTalked: string;
  lastReplied: string;
  yourPost: { text: string; url: string } | null;
  fallbackPostUrl: string;
  today: string;
  queue: QueueKey;
  target: ReplyTarget | null;
  drafts: EngageDraft[];
  groups: Array<{ key: string; label: string; dm: boolean; target: ReplyTarget | null; drafts: EngageDraft[] }>;
  readOnly: boolean;
  dm: boolean;
  surfacedAt: string;
  timeline: Array<{ date: string; side: string; link: string }>;
};

export function queueDeck(db: DB, queue: QueueKey, host: LinkHost = "x.com", today = istDate()): { cards: EngageCard[]; counts: Record<QueueKey, number>; ids: Record<QueueKey, number[]> } {
  const counts = { new_today: 0, waiting: 0, my_comments: 0, followup_due: 0 };
  const ids: Record<QueueKey, number[]> = { new_today: [], waiting: [], my_comments: [], followup_due: [] };
  const rows = all(
    db,
    `SELECT cadence.person_id, cadence.feed_queue, cadence.queue_reason, cadence.feed_source, cadence.feed_post_url, cadence.feed_sort,
            cadence.day1_due, cadence.day4_due, cadence.next_public_on, cadence.last_reply_at, cadence.feed_dm, cadence.status,
            people.name, people.handle, people.x_user_id
     FROM cadence JOIN people ON people.id = cadence.person_id
     WHERE cadence.status != 'opt_out'
     ORDER BY cadence.feed_sort, people.handle`,
  );
  const acts = localActs(db);
  const cards: EngageCard[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    let feedKey = (QUEUE_KEYS as readonly string[]).includes(str(row.feed_queue)) ? str(row.feed_queue) as QueueKey : null;
    const handle = actHandle(str(row.handle));
    const mine = acts.get(handle) || [];
    const replyNotes = readToReply(str(row.feed_dm));
    const exchanges = mine.length || replyNotes.suggestions.length
      ? all(db, "SELECT side, exchange_date FROM cadence_exchanges WHERE person_id = ?", [Number(row.person_id)]).map((item) => ({ side: str(item.side), date: str(item.exchange_date) }))
      : [];
    const blocked = replyNotes.doNotEngage || replyNotes.cadenceStatus === "dormant" || replyNotes.cadenceStatus === "opt_out";
    let surfaced = blocked ? "" : toReplySurfaced(replyNotes.suggestions, exchanges, today);
    const higher = feedKey === "my_comments" || feedKey === "followup_due";
    if (blocked && feedKey === "new_today") feedKey = null;
    if (!blocked && !higher && (surfaced || feedKey === "new_today")) feedKey = "new_today";
    const returned = blocked ? null : activePublicReturn(db, Number(row.person_id));
    if (returned) {
      feedKey = "new_today";
      if (!surfaced) surfaced = returned.surfacedAt;
    }
    if (!feedKey && !mine.length) continue;
    const card = engageCard(db, row, host, today);
    card.surfacedAt = surfaced;
    const resolved = applyLocalQueue({
      feedQueue: feedKey,
      acts: mine,
      exchanges,
      draftTweetIds: card.drafts.map((draft) => draft.tweetId),
    });
    const handleKey = actHandle(str(row.handle));
    if (!handleKey || seen.has(handleKey)) continue;
    const latestAct = [...mine].sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    let queueName = resolved.queue;
    if (queueName && latestAct && normalizeAct(latestAct.action) === "they_replied") queueName = "new_today";
    if (!queueName) continue;
    seen.add(handleKey);
    const shown = resolved.hidden.size ? filterHidden(card, resolved.hidden) : card;
    shown.queue = queueName;
    shown.readOnly = queueName === "waiting";
    counts[queueName] += 1;
    ids[queueName].push(Number(row.person_id));
    if (queueName === queue) cards.push(shown);
  }
  if (queue === "new_today") {
    cards.sort((a, b) => (a.surfacedAt || a.lastTalked || "9999").localeCompare(b.surfacedAt || b.lastTalked || "9999") || a.handle.localeCompare(b.handle));
  }
  if (queue === "waiting") {
    cards.sort((a, b) => (a.lastReplied || a.lastTalked || "9999").localeCompare(b.lastReplied || b.lastTalked || "9999") || a.handle.localeCompare(b.handle));
  }
  return { cards, counts, ids };
}

function readToReply(raw: string): { doNotEngage: boolean; cadenceStatus: string; suggestions: ToReplySuggestion[] } {
  const empty = { doNotEngage: false, cadenceStatus: "", suggestions: [] as ToReplySuggestion[] };
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as { do_not_engage?: boolean; cadence_status?: string | null; to_reply?: Array<{ kind?: string; surfaced_at?: string; tweet_ids?: string[] }> };
    const suggestions = Array.isArray(parsed.to_reply) ? parsed.to_reply.map((item) => ({
      kind: String(item.kind || ""),
      surfacedAt: String(item.surfaced_at || ""),
      tweetIds: Array.isArray(item.tweet_ids) ? item.tweet_ids.map(String) : [],
    })) : [];
    return { doNotEngage: parsed.do_not_engage === true, cadenceStatus: String(parsed.cadence_status || ""), suggestions };
  } catch {
    return empty;
  }
}

function filterHidden(card: EngageCard, hidden: Set<string>): EngageCard {
  const drafts = card.drafts.filter((draft) => !draft.tweetId || !hidden.has(draft.tweetId));
  const groups = card.groups
    .map((group) => ({ ...group, drafts: group.drafts.filter((draft) => !draft.tweetId || !hidden.has(draft.tweetId)) }))
    .filter((group) => group.drafts.length || group.dm);
  return { ...card, drafts, groups };
}

function localActs(db: DB): Map<string, LocalAct[]> {
  const map = new Map<string, LocalAct[]>();
  const add = (handle: string, act: LocalAct) => {
    const key = actHandle(handle);
    if (!key) return;
    const list = map.get(key) || [];
    const stamp = `${normalizeAct(act.action)}|${act.tweetId}|${act.at}`;
    if (list.some((item) => `${normalizeAct(item.action)}|${item.tweetId}|${item.at}` === stamp)) return;
    list.push(act);
    map.set(key, list);
  };
  for (const row of all(db, `SELECT tap_events.action, tap_events.created_at, tap_events.tweet_id, tap_events.handle, people.handle AS person_handle
     FROM tap_events LEFT JOIN people ON people.id = tap_events.person_id`)) {
    if (str(row.action) === "undo") continue;
    add(str(row.handle) || str(row.person_handle), { action: str(row.action), at: str(row.created_at), tweetId: str(row.tweet_id) });
  }
  try {
    for (const event of listLocalEvents()) {
      add(event.handle, { action: event.action, at: event.at, tweetId: event.draft_used?.reply_to_tweet_id || "" });
    }
  } catch {
    // A missing sync folder does not change the queues already stored in SQLite.
  }
  return map;
}

function engageCard(db: DB, row: Record<string, unknown>, host: LinkHost, today: string): EngageCard {
  const handle = str(row.handle);
  const drafts = listOpenDrafts(db, Number(row.person_id)).map((item) => {
    const meta = parseMeta(item.meta);
    const target = readReplyTarget({ ...meta, reply_target: meta.reply_target, reply_to_url: item.replyToUrl, reply_to_tweet_id: item.replyToTweetId, post_url: item.postUrl });
    const placeholder = meta.placeholder === true;
    const rawId = item.kind === "dm" ? "" : (target?.tweetId || item.replyToTweetId);
    const tweetId = /^\d+$/.test(rawId) ? rawId : "";
    const href = statusUrl(target?.authorHandle || handle, tweetId, host);
    const prefilled = prefilledUrl({ intentUrl: item.intentUrl, tweetId, text: item.text }, host);
    return {
      id: item.id,
      text: item.text,
      href,
      prefilled,
      label: draftLabel({
        label: meta.label,
        variation: meta.variation || item.slot,
        n: item.slot,
        situation: item.situation,
        style: item.style,
        angle: meta.angle,
        origin: item.origin,
      }),
      placeholder,
      postUrl: target?.url || item.postUrl,
      kind: item.kind,
      tweetId,
      target: item.kind === "dm" ? null : target,
    };
  });
  const groups = groupDrafts(drafts);
  const first = groups[0];
  const dm = Boolean(first?.dm);
  const queue = str(row.feed_queue) as QueueKey;
  const exchanges = all(db, "SELECT exchange_date, side, link FROM cadence_exchanges WHERE person_id = ?", [Number(row.person_id)]);
  const talked = exchanges.map((item) => ({ date: str(item.exchange_date), side: str(item.side), link: str(item.link) }));
  const yourPost = vbParent(drafts) || vbStatus(talked);
  return {
    id: Number(row.person_id),
    name: str(row.name) || bareHandle(handle),
    handle: bareHandle(handle),
    reason: str(row.queue_reason),
    source: str(row.feed_source),
    nudge: queue === "waiting" ? upcoming([str(row.day1_due), str(row.day4_due), str(row.next_public_on)], today) : "",
    lastTalked: latestStamp(talked),
    lastReplied: latestStamp(talked, "vb") || (queue === "waiting" ? str(row.last_reply_at) : ""),
    yourPost,
    fallbackPostUrl: str(row.feed_post_url),
    today,
    queue,
    target: first?.target || null,
    drafts: drafts.map(({ target: _target, ...item }) => item),
    groups,
    readOnly: queue === "waiting",
    dm,
    surfacedAt: "",
    timeline: talked.map((item) => ({ date: item.date, side: item.side, link: item.link })),
  };
}

export function leadFor(card: EngageCard, postIndex: number, host: LinkHost = "x.com"): LeadPart[] {
  const group = card.groups[postIndex] || card.groups[0];
  const post = group?.dm ? null : group?.target || null;
  const parent = post?.parent;
  const selected = parent && bareHandle(parent.authorHandle).toLowerCase() === "vaibhavcreates" && (parent.text || parent.url)
    ? { text: parent.text, url: parent.url }
    : card.yourPost;
  const yours = selected ? { text: selected.text, url: selected.url ? httpsLink(selected.url, host) : "" } : null;
  return cardLead({
    queue: card.queue,
    name: card.name,
    handle: card.handle,
    reason: card.reason,
    source: card.source,
    profileUrl: card.handle ? httpsLink(`https://x.com/${bareHandle(card.handle)}`, host) : "",
    yourPost: yours && (yours.text || yours.url) ? yours : null,
    theirPostUrl: httpsLink(post?.url || card.fallbackPostUrl, host),
    daysSinceTalk: daysSince(card.lastTalked, card.today),
    daysSinceReply: daysSince(card.lastReplied, card.today),
    nudge: card.nudge,
  });
}

function vbParent(drafts: Array<{ target: ReplyTarget | null }>): { text: string; url: string } | null {
  for (const draft of drafts) {
    const parent = draft.target?.parent;
    if (!parent || bareHandle(parent.authorHandle).toLowerCase() !== "vaibhavcreates") continue;
    if (parent.text || parent.url) return { text: parent.text, url: parent.url };
  }
  return null;
}

function vbStatus(rows: Array<{ date: string; link: string }>): { text: string; url: string } | null {
  let best = "";
  let url = "";
  for (const row of rows) {
    if (!/vaibhavcreates\/status\//i.test(row.link)) continue;
    if (!url || row.date >= best) {
      best = row.date;
      url = row.link;
    }
  }
  return url ? { text: "", url } : null;
}

function latestStamp(rows: Array<{ date: string; side: string }>, side = ""): string {
  let best = "";
  for (const row of rows) {
    if (side && row.side !== side) continue;
    if (!/^(\d{4}-\d{2}-\d{2})/.test(row.date.trim())) continue;
    if (row.date > best) best = row.date;
  }
  return best;
}

function upcoming(dates: string[], today: string): string {
  const future = dates.map((item) => item.slice(0, 10)).filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item) && item >= today).sort();
  return future[0] || "";
}

function groupDrafts(drafts: Array<EngageDraft & { target: ReplyTarget | null }>): EngageCard["groups"] {
  const groups: EngageCard["groups"] = [];
  let posts = 0;
  for (const draft of drafts) {
    const dm = draft.kind === "dm" || !draft.tweetId && draft.kind === "dm";
    const key = draft.kind === "dm" ? "dm" : draft.tweetId || (draft.postUrl ? `url:${draft.postUrl}` : `draft:${draft.id}`);
    let group = groups.find((item) => item.key === key);
    if (!group) {
      const isDm = draft.kind === "dm";
      posts += isDm ? 0 : 1;
      group = { key, label: isDm ? "DM" : `Post ${posts}`, dm: isDm, target: isDm ? null : draft.target, drafts: [] };
      groups.push(group);
    }
    const { target: _target, ...item } = draft;
    group.drafts.push(item);
  }
  return groups;
}

function parseMeta(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function matchesFilter(person: NetworkingPerson, filter: string): boolean {
  if (filter === "engaging") return person.status === "active" && (person.stage === "engaging" || person.stage === "public");
  if (filter === "day1") return person.status === "active" && person.stage === "dm" && !person.day1Sent;
  if (filter === "day4") return person.status === "active" && person.stage === "dm" && person.day1Sent && !person.day4Sent;
  return person.status === filter;
}

function buildNetworking(db: DB, personId: number, name: string, handle: string, xUserId: string): NetworkingPerson | null {
  const state = loadCadence(db, personId);
  if (!state) return null;
  const notes = listCadenceNotes(db, personId).map((note) => note.body).filter(Boolean).join("\n\n");
  const exchanges = all(
    db,
    "SELECT side, link, note FROM cadence_exchanges WHERE person_id = ? ORDER BY exchange_date DESC, id DESC",
    [personId],
  );
  const postUrl = str(exchanges.find((row) => str(row.link))?.link);
  const postText = str(exchanges.find((row) => str(row.side) === "them" && str(row.note))?.note) || str(exchanges.find((row) => str(row.note))?.note);
  const stopped = state.status === "opt_out" || state.status === "dormant";
  let drafts: NetworkingPerson["drafts"] = stopped ? [] : listOpenDrafts(db, personId).map((item) => {
    const dm = item.kind === "dm";
    const href = dm ? (item.intentUrl || dmComposeUrl(handle, xUserId, item.text)) : item.intentUrl;
    return {
      id: item.id,
      text: item.text,
      href,
      label: dm ? "Open DM on X" : "Reply on X",
      postUrl: item.postUrl || item.replyToUrl,
      style: item.style,
      showCopy: dm,
    };
  }).filter((item) => item.href && item.text);
  if (!drafts.length && !stopped && state.status === "active" && state.stage === "dm") {
    ensurePersonDrafts(db, personId);
    const day = state.day1SentOn && !state.day4SentOn ? "day4" : "day1";
    const text = dayCopy(db, personId, day);
    if (text) drafts = [{ id: 0, text, href: dmComposeUrl(handle, xUserId, text), label: "Open DM on X", postUrl, style: "", showCopy: true }];
  } else if (!drafts.length && !stopped && (state.status === "in_conversation" || state.status === "invited")) {
    const text = [state.notes, notes].map((item) => item.trim()).filter(Boolean).join("\n\n");
    if (text) drafts = [{ id: 0, text, href: dmComposeUrl(handle, xUserId, text), label: "Open DM on X", postUrl, style: "", showCopy: true }];
  }
  const starters = drafts.length || stopped || state.status !== "active" || (state.stage !== "engaging" && state.stage !== "public")
    ? []
    : replyStarters(postText, { what: state.what, interests: state.interests, goals: state.goals, notes: state.notes });
  const first = drafts[0];
  const shownPost = first?.postUrl || postUrl;

  return {
    id: personId,
    name: name || handle,
    handle,
    xUserId,
    status: state.status,
    statusText: statusLabel(state.status),
    stageText: stageLabel(state.stage),
    stage: state.stage,
    day1Sent: Boolean(state.day1SentOn),
    day4Sent: Boolean(state.day4SentOn),
    postUrl: shownPost,
    primaryHref: first?.href || "",
    primaryLabel: first?.label || "",
    draft: first?.text || "",
    showCopy: Boolean(first?.showCopy),
    drafts,
    starters,
    newsletterOn: state.newsletterTopic,
  };
}

function dayCopy(db: DB, personId: number, day: "day1" | "day4"): string {
  const assets = listAssets(db, personId).filter((asset) => asset.day === day);
  const picked = assets.find((asset) => asset.writerDraft.trim()) || assets[0];
  if (!picked) return "";
  return [shownAsset(picked), picked.dmText].filter(Boolean).join("\n\n");
}
