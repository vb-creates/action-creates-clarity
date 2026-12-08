import { personCadenceAction } from "@/app/cadence/actions";
import { AngleFields } from "@/components/angle-fields";
import { CopyButton } from "@/components/copy-button";
import { DAY1_TYPES, DAY4_TYPES, dmUrl, stageLabel, statusLabel } from "@/lib/cadence";
import { inviteFor, listAssets, listCadenceNotes, loadCadence, personXUserId, shownAsset, type AssetRow } from "@/lib/cadence-store";
import { listExchanges } from "@/lib/import-people";
import type { DB } from "@/lib/db";
import { istDate } from "@/lib/ist";

const labels: Record<string, string> = Object.fromEntries([...DAY1_TYPES, ...DAY4_TYPES]);

export function CadencePanel({ db, personId, handle }: { db: DB; personId: number; handle: string }) {
  const cadence = loadCadence(db, personId);
  if (!cadence) return null;
  const stopped = cadence.status === "opt_out" || cadence.status === "dormant";
  const assets = listAssets(db, personId);
  const notes = listCadenceNotes(db, personId);
  const invite = cadence.newsletterTopic && cadence.status === "in_conversation" ? inviteFor(db) : null;
  const profile = `https://x.com/${handle}`;
  const messages = dmUrl(handle, personXUserId(db, personId));
  const history = listExchanges(db, personId);
  const today = istDate();

  return (
    <section className="stack" id="cadence">
      <article className="card stack">
        <h2>Cadence</h2>
        <p>{statusLabel(cadence.status)} · {stageLabel(cadence.stage)}</p>
        {cadence.publicTouches ? <p className="hint">Public touches logged: {cadence.publicTouches}. Next: {cadence.nextPublicOn || "—"}</p> : null}
        {cadence.day1Due ? <p className="hint">Day 1 {cadence.day1Due}{cadence.day1SentOn ? ` · sent ${cadence.day1SentOn}` : ""}</p> : null}
        {cadence.day4Due ? <p className="hint">Day 4 {cadence.day4Due}{cadence.day4SentOn ? ` · sent ${cadence.day4SentOn}` : ""}</p> : null}
        <form action={personCadenceAction}>
          <input type="hidden" name="personId" value={personId} />
          <button className="btn" type="submit" name="intent" value="opt_out">Opt-out / said no</button>
        </form>
      </article>

      {(cadence.stage === "public" || cadence.stage === "engaging") && !stopped ? (
        <form action={personCadenceAction} className="card stack">
          <h2>Public reply</h2>
          <input type="hidden" name="personId" value={personId} />
          <AngleFields values={{ agree: cadence.agree, nuance: cadence.nuance, perspective: cadence.perspective, resource: cadence.resource }} />
          <label className="field"><span>Reply link, optional</span><input name="replyUrl" type="url" aria-label="Reply link" /></label>
          <div className="actions">
            <button className="btn" type="submit" name="intent" value="angles">Save replies</button>
            <button className="btn primary" type="submit" name="intent" value="replied">I replied</button>
            <a className="btn" href={profile} target="_blank" rel="noreferrer">Open on X</a>
          </div>
        </form>
      ) : null}

      {!stopped ? (
        <form action={personCadenceAction} className="card stack">
          <h2>Log exchange</h2>
          <input type="hidden" name="personId" value={personId} />
          <label className="field"><span>Date</span><input name="exchangeDate" type="date" defaultValue={today} required aria-label="Exchange date" /></label>
          <label className="field"><span>Link</span><input name="link" type="url" placeholder="https://x.com/…/status/…" aria-label="Exchange link" /></label>
          <div className="actions">
            <button className="btn" type="submit" name="intent" value="log_vb">I engaged</button>
            <button className="btn" type="submit" name="intent" value="log_them">They engaged</button>
          </div>
        </form>
      ) : null}

      {(cadence.stage === "public" || cadence.stage === "engaging") && cadence.status === "active" ? (
        <form action={personCadenceAction} className="card stack">
          <h2>They engaged</h2>
          <input type="hidden" name="personId" value={personId} />
          <input type="hidden" name="screenshotPath" value={cadence.screenshotPath} />
          <label className="field"><span>Link</span><input name="sourceUrl" defaultValue={cadence.sourceUrl} aria-label="Link" /></label>
          <label className="field"><span>What they do</span><textarea name="what" rows={2} defaultValue={cadence.what} /></label>
          <label className="field"><span>Interests</span><textarea name="interests" rows={2} defaultValue={cadence.interests} /></label>
          <label className="field"><span>Current goals</span><textarea name="goals" rows={2} defaultValue={cadence.goals} /></label>
          <label className="field"><span>Notes</span><textarea name="notes" rows={2} defaultValue={cadence.notes} /></label>
          <button className="btn" type="submit" name="intent" value="engage">Save context</button>
        </form>
      ) : null}

      {cadence.stage === "dm" && cadence.status === "active" ? (
        <form action={personCadenceAction}>
          <input type="hidden" name="personId" value={personId} />
          <button className="btn primary" type="submit" name="intent" value="they_replied">They replied</button>
        </form>
      ) : null}

      {assets.map((asset) => (
        <AssetEditor key={asset.id} asset={asset} personId={personId} profile={messages} today={today} stopped={stopped} label={labels[asset.assetType] || asset.assetType} />
      ))}

      {history.length ? (
        <article className="card stack">
          <h2>Exchanges</h2>
          {history.map((item) => (
            <p key={`x-${item.id}`}>
              <span className="hint">{[item.date, item.side, item.kind].filter(Boolean).join(" · ")}</span><br />
              {item.note || null} {item.link ? <a href={item.link} target="_blank" rel="noreferrer">{item.link}</a> : null}
            </p>
          ))}
        </article>
      ) : null}

      {cadence.status === "in_conversation" || notes.length ? (
        <article className="card stack">
          <h2>Conversation</h2>
          {notes.map((note) => (
            <p key={note.id}><span className="hint">{note.createdAt}</span><br />{note.body}</p>
          ))}
          {!stopped ? (
            <form action={personCadenceAction} className="stack">
              <input type="hidden" name="personId" value={personId} />
              <textarea name="body" rows={3} placeholder="What you learned" aria-label="Conversation note" />
              <div className="actions">
                <button className="btn" type="submit" name="intent" value="note">Add note</button>
                <button className="btn primary" type="submit" name="intent" value="they_replied">They replied</button>
              </div>
            </form>
          ) : null}
          {cadence.status === "in_conversation" ? (
            <form action={personCadenceAction}>
              <input type="hidden" name="personId" value={personId} />
              <input type="hidden" name="on" value={cadence.newsletterTopic ? "0" : "1"} />
              <button className="btn" type="submit" name="intent" value="newsletter">
                {cadence.newsletterTopic ? "Conversation touched a newsletter topic: on" : "Conversation touched a newsletter topic: off"}
              </button>
            </form>
          ) : null}
          {invite ? (
            <div className="stack">
              <p className="post-body" id={`invite-${personId}`}>{invite.text}</p>
              <p className="hint">{invite.link || "The Beehiiv link is empty in Settings."}</p>
              <div className="actions">
                <CopyButton text={`${invite.text}${invite.link ? `\n${invite.link}` : ""}`} />
                <a className="btn" href={messages} target="_blank" rel="noreferrer">Open on X</a>
                <form action={personCadenceAction}>
                  <input type="hidden" name="personId" value={personId} />
                  <button className="btn" type="submit" name="intent" value="invited">Invited</button>
                </form>
              </div>
            </div>
          ) : null}
          {cadence.status === "invited" ? (
            <form action={personCadenceAction}>
              <input type="hidden" name="personId" value={personId} />
              <button className="btn primary" type="submit" name="intent" value="subscribed">Subscribed</button>
            </form>
          ) : null}
        </article>
      ) : null}
    </section>
  );
}

function AssetEditor({
  asset,
  personId,
  profile,
  today,
  stopped,
  label,
}: {
  asset: AssetRow;
  personId: number;
  profile: string;
  today: string;
  stopped: boolean;
  label: string;
}) {
  const copy = shownAsset(asset);
  return (
    <form action={personCadenceAction} className="card stack">
      <h2>{asset.day === "day1" ? "Day 1" : "Day 4"} · {label}</h2>
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="assetId" value={asset.id} />
      <label className="field"><span>Asset</span><textarea name="body" rows={6} defaultValue={asset.body} /></label>
      <label className="field"><span>DM</span><textarea name="dmText" rows={2} defaultValue={asset.dmText} /></label>
      <label className="field">
        <span>Paste a Content Writer draft</span>
        <textarea name="writerDraft" rows={4} defaultValue={asset.writerDraft} placeholder="This replaces the template when it is filled in." />
      </label>
      <div className="actions">
        <CopyButton text={`${copy}\n\n${asset.dmText}`.trim()} />
        <a className="btn" href={profile} target="_blank" rel="noreferrer">Open on X</a>
        {!stopped ? <button className="btn" type="submit" name="intent" value="asset">Save draft</button> : null}
      </div>
      {!stopped ? (
        <div className="actions">
          <input name="sentOn" type="date" defaultValue={asset.sentOn || today} aria-label="Sent date" />
          <button className="btn primary" type="submit" name="intent" value="sent">Mark sent</button>
          {asset.sentOn ? <span className="hint">Sent {asset.sentOn}</span> : null}
        </div>
      ) : null}
    </form>
  );
}
