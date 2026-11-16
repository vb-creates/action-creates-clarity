import { decideAction, refreshBeehiivAction, saveAssetAction } from "@/app/ledger/actions";
import { CopyLine } from "@/components/copy-line";
import { Flash } from "@/components/flash";
import { beehiivConfig } from "@/lib/beehiiv";
import { getDb } from "@/lib/db";
import { latestSnapshot, listAssets, weeklySubscribers } from "@/lib/growth";
import { PLAYBOOKS } from "@/lib/subscribe-link";

export const metadata = { title: "Ledger" };

export default async function LedgerPage({ searchParams }: { searchParams: Promise<{ error?: string; saved?: string }> }) {
  const params = await searchParams;
  const db = getDb();
  const snapshot = latestSnapshot(db);
  const assets = listAssets(db);
  const weeks = weeklySubscribers(db);
  const hasKey = Boolean(beehiivConfig(process.env));
  const saved = params.saved === "asset" ? "Asset saved." : params.saved === "decision" ? "Decision saved." : params.saved === "beehiiv" ? "Beehiiv snapshot saved." : "";
  return (
    <>
      <Flash message={saved} error={params.error ? decodeURIComponent(params.error) : ""} />
      <header className="page-head">
        <h1>Ledger</h1>
        <p className="hint">Each asset is one tracked subscribe link. Signups come from Beehiiv when the key is set.</p>
      </header>
      {!hasKey ? <p className="chat-card">Add your Beehiiv key. Put BEEHIIV_API_KEY in .env.local. The publication id is already in .env.example.</p> : (
        <form action={refreshBeehiivAction}><button className="btn" type="submit">Pull Beehiiv now</button></form>
      )}
      {snapshot ? (
        <section className="chat-card">
          <p className="kicker">{snapshot.source === "baseline" ? "Baseline 16 Nov 2026, 12:10 PM IST" : `Live snapshot ${snapshot.takenOn}`}</p>
          <p>{snapshot.active == null ? "Active subscribers unknown" : `${snapshot.active} active subscribers`}</p>
          <p>Last 7 days: {snapshot.new7 == null ? "new unknown" : `${snapshot.new7} new`}, {snapshot.churned7 == null ? "churned unknown" : `${snapshot.churned7} churned`}, {snapshot.net7 == null ? "net unknown" : `net ${snapshot.net7}`}</p>
          <p>Open rate {snapshot.openRate == null ? "unknown" : `${(snapshot.openRate * 100).toFixed(2)}%`} · click rate {snapshot.clickRate == null ? "unknown" : `${(snapshot.clickRate * 100).toFixed(2)}%`}</p>
          {snapshot.acquisition.length ? (
            <ul className="draft-list">
              {snapshot.acquisition.map((row) => <li key={row.source}>{row.source}: {row.count}</li>)}
            </ul>
          ) : <p className="hint">Acquisition sources unknown on this snapshot.</p>}
        </section>
      ) : null}
      <form className="chat-card" action={saveAssetAction}>
        <p className="kicker">New asset</p>
        <label>Playbook
          <select name="playbook" defaultValue="networking">
            {PLAYBOOKS.map((playbook) => <option key={playbook} value={playbook}>{playbook}</option>)}
          </select>
        </label>
        <label>Asset name <input name="name" required /></label>
        <label>Effort <input name="effort" placeholder="Leave blank if you have not logged it" /></label>
        <button className="btn" type="submit">Save asset</button>
      </form>
      <section>
        {assets.length ? assets.map((asset) => (
          <article key={asset.id} className="chat-card">
            <p className="kicker">{asset.playbook}</p>
            <h2>{asset.name}</h2>
            <CopyLine text={asset.url} />
            <p>Effort: {asset.effort || "not logged"}</p>
            <p>Signups {asset.signups} · confirmed {asset.confirmed} · 30-day active {asset.qualifiedActive}{asset.unknownQualified ? ` · ${asset.unknownQualified} still unknown` : ""}</p>
            <form action={decideAction}>
              <input type="hidden" name="id" value={asset.id} />
              <label>Decision
                <select name="decision" defaultValue={asset.decision}>
                  <option value="">not set</option>
                  <option value="repeat">repeat</option>
                  <option value="change">change</option>
                  <option value="stop">stop</option>
                </select>
              </label>
              <button className="btn" type="submit">Save decision</button>
            </form>
          </article>
        )) : <p className="hint">No assets yet.</p>}
      </section>
      <section className="chat-card">
        <p className="kicker">Weekly subscribers</p>
        {weeks.length ? weeks.map((row) => <p key={`${row.week}-${row.playbook}`}>{row.week} · {row.playbook} · {row.signups}</p>) : <p className="hint">No subscriber weeks yet.</p>}
      </section>
    </>
  );
}
