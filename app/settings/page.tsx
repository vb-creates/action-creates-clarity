import { importPeopleAction, saveLinkHostAction, saveNewsletterAction, syncFeedAction, syncNowAction } from "@/app/cadence/actions";
import { syncStatus } from "@/lib/acc-sync";
import { lastFeedSync } from "@/lib/sync-feed";
import { newsletterSettings } from "@/lib/cadence-store";
import { onboardingAction, reopenOnboardingAction } from "@/app/onboarding/actions";
import { importKnowledgeAction, saveSettingsAction, syncNotionAction } from "@/app/work-actions";
import { Flash } from "@/components/flash";
import { ensureSeed } from "@/lib/checkin";
import { getDb } from "@/lib/db";
import { linkHost } from "@/lib/queues";
import { getSetting } from "@/lib/sql";
import { knowledgePageCount } from "@/lib/notion-tree";
import { allowlist, knowledgeSyncStatus, listKnowledge } from "@/lib/knowledge";
import { unblockTasteAction } from "@/app/settings/taste-action";
import { releasePersonAction, resetPeopleAction, resumeDiscoveryAction } from "@/app/settings/people-reset-action";
import { currentTaste } from "@/lib/taste";
import { dollars, notionToken, spendCapCents, usageLabel, xConnected, xUsername } from "@/lib/xguard";
import { articlePrepNotices } from "@/lib/article-jobs";
import { saveContentStrategyAction } from "@/app/settings/strategy-action";

export const metadata = { title: "Settings" };

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  ensureSeed(db);
  const saved = params.saved === "1"
    ? "Settings saved."
    : params.saved === "sync"
      ? "Notion pages synced into local memory."
      : params.saved === "import"
        ? "Page saved. The chat can use it with no token."
        : params.saved === "x"
          ? "X is connected for reading only."
          : params.saved === "people"
            ? "People JSON imported."
            : params.saved === "feed"
              ? "Reply guy feed synced."
              : params.saved === "acc"
                ? "acc-sync pulled and the outbox pushed."
                : params.saved === "host"
                  ? "Reply links will open on the host you picked."
                  : params.saved === "taste"
                    ? "That person can show up again."
                    : params.saved === "people-reset"
                      ? "People queues were archived. Discovery stays paused."
                      : params.saved === "discovery"
                        ? "Discovery can run on the next open."
                        : params.saved === "strategy"
                          ? "Strategy page id saved."
                          : undefined;
  const taste = currentTaste(db);
  const weights = Object.entries(taste.token_weights);
  const liked = weights.filter(([, weight]) => weight > 0).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([word]) => word);
  const disliked = weights.filter(([, weight]) => weight < 0).sort((a, b) => a[1] - b[1]).slice(0, 8).map(([word]) => word);

  return (
    <>
      <header className="page-head">
        <h1>Settings</h1>
        <p className="lede">Notion pages ACC may read, and the monthly ceiling on X calls. Writing to X is not a setting.</p>
      </header>
      <Flash error={params.error} ok={saved} />
      <form action={saveSettingsAction} className="card stack">
        <label className="field">
          <span>Notion allowlist</span>
          <textarea name="allowlist" rows={6} defaultValue={allowlist(db)} />
          <small>One page or database URL or id per line. The publishing calendar id is included. Add transcript pages here later.</small>
        </label>
        <label className="field">
          <span>Monthly X spend cap (USD)</span>
          <input name="cap" inputMode="decimal" defaultValue={(spendCapCents(db) / 100).toFixed(2)} />
          <small>{usageLabel(db)}. Estimates are local: search $0.10, a read $0.05. At the cap, X calls stop.</small>
        </label>
        <button className="btn primary" type="submit">Save settings</button>
      </form>
      <section className="card stack" data-strategy-warning="true">
        <h2>Master Content Strategy</h2>
        {articlePrepNotices(db).filter((notice) => /Strategy|Content Map|methods page|voice page/i.test(notice)).map((notice) => <p key={notice} role="status">{notice}</p>)}
        <p className="hint">The handbook is a local file, data/strategy/master-content-strategy.md, or a Notion page id. The file stays on this machine.</p>
        <form action={saveContentStrategyAction} className="stack">
          <label className="field">Notion page id
            <input name="pageId" defaultValue={getSetting(db, "content_strategy_page_id")} placeholder="Optional Notion page id" />
          </label>
          <button className="btn" type="submit">Save strategy page</button>
        </form>
      </section>
      <section className="card stack">
        <h2>Notion</h2>
        <p className="hint">{notionToken() ? "Token is set in the environment." : "No ACC_NOTION_TOKEN. Paste pages below."}</p>
        <p className="hint">Sync status: {knowledgeSyncStatus(db)} · Last successful sync: {getSetting(db,"notion_last_success") || "Not recorded"} · Knowledge pages: {knowledgePageCount(db)}</p>
        {notionToken() ? (
          <form action={syncNotionAction}>
            <button className="btn" type="submit">Sync allowlist</button>
          </form>
        ) : null}
        <ul className="plain">
          {listKnowledge(db).map((page) => (
            <li key={page.id}>{page.title}{page.syncedAt ? " · synced" : " · seeded"}</li>
          ))}
        </ul>
      </section>
      <form action={importKnowledgeAction} className="card stack">
        <h2>Paste a page</h2>
        <input name="title" required placeholder="Title" aria-label="Title" />
        <input name="url" placeholder="https://… optional" aria-label="URL" />
        <textarea name="body" rows={8} required placeholder="Paste the page text." />
        <button className="btn" type="submit">Save into memory</button>
      </form>
      <form action={saveNewsletterAction} className="card stack">
        <h2>Newsletter invite</h2>
        <p className="hint">Starts empty. The invite uses these words only after a conversation has touched a newsletter topic.</p>
        <label className="field"><span>Themes</span><input name="themes" defaultValue={newsletterSettings(db).themes} aria-label="Themes" /></label>
        <label className="field"><span>Beehiiv link</span><input name="link" defaultValue={newsletterSettings(db).link} aria-label="Beehiiv link" /></label>
        <button className="btn" type="submit">Save newsletter</button>
      </form>
      <form action={importPeopleAction} className="card stack">
        <h2>Import people JSON</h2>
        <p className="hint">Leave the file empty to import data/import/reply_guy_people.json. Running it again does not duplicate people or replace status, notes, or drafts.</p>
        <input name="file" type="file" accept="application/json,.json" aria-label="People JSON" />
        <button className="btn" type="submit">Import people JSON</button>
      </form>
      <form action={syncFeedAction} className="card stack">
        <h2>Sync Reply guy feed</h2>
        <p className="hint">Reads data/import/feed/reply_guy_contacts.json. Leave the file empty to use that path.</p>
        {lastFeedSync(db) ? (
          <p className="hint">
            Last sync {lastFeedSync(db)?.syncedAt}. New {lastFeedSync(db)?.new}, updated {lastFeedSync(db)?.updated}, unchanged {lastFeedSync(db)?.unchanged}, drafts {lastFeedSync(db)?.drafts}.
          </p>
        ) : <p className="hint">No sync yet.</p>}
        <input name="file" type="file" accept="application/json,.json" aria-label="Reply guy feed" />
        <button className="btn" type="submit">Sync Reply guy feed</button>
      </form>
      <form action={syncNowAction} className="card stack">
        <h2>acc-sync</h2>
        <p className="hint">The laptop pulls feed/reply_guy_contacts.json from the acc-sync branch and pushes cadence taps to sync/events. The local feed file is the fallback.</p>
        <p>Last pulled {syncStatus(db).pulledAt || "never"}</p>
        <p>Last pushed {syncStatus(db).pushedAt || "never"}</p>
        <p>Outbox {syncStatus(db).outbox}</p>
        {syncStatus(db).pullError ? <p className="hint">{syncStatus(db).pullError}</p> : null}
        {syncStatus(db).pushError ? <p className="hint">{syncStatus(db).pushError}</p> : null}
        <button className="btn primary" type="submit">Sync now</button>
      </form>
      <form action={saveLinkHostAction} className="card stack">
        <h2>Where reply links open</h2>
        <p className="hint">Every X link opens in a new tab on a local page, then continues to the post. twitter.com is the default. The Windows X app usually claims x.com, and twitter.com status links stay in the browser.</p>
        <label className="pick"><input type="radio" name="host" value="twitter.com" defaultChecked={linkHost(getSetting(db, "link_host")) === "twitter.com"} /> twitter.com</label>
        <label className="pick"><input type="radio" name="host" value="x.com" defaultChecked={linkHost(getSetting(db, "link_host")) === "x.com"} /> x.com</label>
        <button className="btn" type="submit">Save link host</button>
      </form>
      <form action={reopenOnboardingAction}>
        <button className="btn" type="submit">Replay onboarding</button>
      </form>
      <section className="card stack">
        <h2>Taste</h2>
        <p className="hint">ACC is learning: {taste.replied} replied, {taste.skipped} skipped</p>
        <h3>Blocked people</h3>
        {taste.blocked_handles.length ? taste.blocked_handles.map((handle) => (
          <form key={handle} action={unblockTasteAction} className="inline">
            <input type="hidden" name="handle" value={handle} />
            <span>@{handle}</span>
            <button className="text-link" type="submit">Unblock</button>
          </form>
        )) : <p className="hint">Nobody is blocked.</p>}
        <h3>Left out of discovery</h3>
        {taste.excluded_handles.length ? taste.excluded_handles.map((handle) => (
          <form key={handle} action={releasePersonAction} className="inline">
            <input type="hidden" name="handle" value={handle} />
            <span>@{handle}</span>
            <button className="text-link" type="submit">Allow again</button>
          </form>
        )) : <p className="hint">Nobody is left out.</p>}
        <p>Liked words: {liked.length ? liked.join(", ") : "none yet"}</p>
        <p>Disliked words: {disliked.length ? disliked.join(", ") : "none yet"}</p>
      </section>
      <form action={resetPeopleAction} className="card stack">
        <h2>Archive People and start clean</h2>
        <p className="hint">Archives the six queues, chats, and the cadence lists on this laptop, then clears the queues. It does not touch X, Content, Journal, or Study. Type reset people to confirm. This cannot be undone from here.</p>
        <input name="confirm" aria-label="Type reset people" placeholder="reset people" />
        <button className="btn" type="submit">Archive and clear People</button>
      </form>
      <form action={resumeDiscoveryAction} className="card stack">
        <h2>Discovery</h2>
        <p className="hint">{getSetting(db, "discovery_hold") === "1" ? "Paused. The morning batch will not run." : "On. The next first open of the day can request people."}</p>
        <input name="confirm" aria-label="Type resume discovery" placeholder="resume discovery" />
        <button className="btn" type="submit">Resume discovery</button>
      </form>
      <section className="card stack">
        <h2>X, read only</h2>
        <p className="hint">
          {xConnected(db) ? `Connected as @${xUsername(db) || "you"}. Scopes are tweet.read, users.read, offline.access.` : "Not connected. Discover can still use a bearer token, and you can paste everything."}
        </p>
        <p>{dollars(spendCapCents(db))} cap · {usageLabel(db)}</p>
        <form action={onboardingAction}>
          <input type="hidden" name="intent" value="x" />
          <button className="btn primary" type="submit">Sign in to X</button>
        </form>
      </section>
    </>
  );
}
