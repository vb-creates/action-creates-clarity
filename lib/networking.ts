import { dmComposeUrl, stageLabel, statusLabel, type CadenceStatus } from "./cadence";
import { ensurePersonDrafts, listAssets, listCadenceNotes, loadCadence, shownAsset } from "./cadence-store";
import type { DB } from "./db";
import { currentDraft, replyStarters } from "./feed-draft";
import { all, str } from "./sql";
import { replyIntent } from "./xguard";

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
  const feed = currentDraft(db, personId);
  const active = feed && !feed.usedOn ? feed : null;
  let draft = "";
  let primaryHref = "";
  let primaryLabel = "";
  let showCopy = false;
  let starters: NetworkingPerson["starters"] = [];
  let shownPost = postUrl;

  if (active?.kind === "public_reply" && active.replyToTweetId) {
    draft = active.text;
    shownPost = active.replyToUrl || postUrl;
    primaryHref = safeReply(active.text, active.replyToTweetId);
    primaryLabel = primaryHref ? "Reply on X" : "";
  } else if (active?.kind === "dm") {
    draft = active.text;
    showCopy = true;
    primaryHref = dmComposeUrl(handle, xUserId, active.text);
    primaryLabel = "Open DM on X";
    if (active.replyToUrl) shownPost = active.replyToUrl;
  } else if (state.status === "active" && state.stage === "dm") {
    ensurePersonDrafts(db, personId);
    const day = state.day1SentOn && !state.day4SentOn ? "day4" : "day1";
    draft = dayCopy(db, personId, day);
    if (draft) {
      showCopy = true;
      primaryHref = dmComposeUrl(handle, xUserId, draft);
      primaryLabel = "Open DM on X";
    }
  } else if (state.status === "in_conversation" || state.status === "invited") {
    draft = [state.notes, notes].map((item) => item.trim()).filter(Boolean).join("\n\n");
    if (draft) {
      showCopy = true;
      primaryHref = dmComposeUrl(handle, xUserId, draft);
      primaryLabel = "Open DM on X";
    }
  } else if (state.status === "active" && (state.stage === "engaging" || state.stage === "public")) {
    starters = replyStarters(postText, { what: state.what, interests: state.interests, goals: state.goals, notes: state.notes });
  }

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
    primaryHref,
    primaryLabel,
    draft,
    showCopy,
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

function safeReply(text: string, tweetId: string): string {
  try {
    return replyIntent(text, tweetId);
  } catch {
    return "";
  }
}
