import Link from "next/link";
import { BulkBox } from "@/components/discover/bulk-box";
import { DecidedList } from "@/components/discover/decided-list";
import { SubmitButton } from "@/components/discover/submit-button";
import { Triage } from "@/components/discover/triage";
import { countCandidates, listCandidates } from "@/lib/discover";
import { searchUrl } from "@/lib/links";
import { getPerson, getProfile } from "@/lib/store";
import type { CandidateStatus } from "@/lib/types";
import { xSearchStatus } from "@/lib/xsearch";
import { scanNow } from "./actions";
import "./discover.css";

export const dynamic = "force-dynamic";

type Params = Record<string, string | string[] | undefined>;

const TABS: { status: CandidateStatus; label: string }[] = [
  { status: "new", label: "New" },
  { status: "accepted", label: "Accepted" },
  { status: "dismissed", label: "Dismissed" },
];

function param(params: Params, name: string): string {
  const value = params[name];
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function count(params: Params, name: string): number {
  return Number(param(params, name)) || 0;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function tabOf(params: Params): CandidateStatus {
  const tab = param(params, "tab");
  return tab === "accepted" || tab === "dismissed" ? tab : "new";
}

function tabHref(status: CandidateStatus): string {
  return status === "new" ? "/discover" : `/discover?tab=${status}`;
}

/** What the last scan, import or accept did, in one line. */
function Outcome({ params }: { params: Params }) {
  if (param(params, "scanned")) {
    const seen = count(params, "scanned");
    const added = count(params, "added");
    const skipped = count(params, "skipped");
    return (
      <p className="banner" role="status">
        Scan done. {plural(seen, "post", "posts")} found, {added} new to you
        {skipped > 0 ? `, ${skipped} skipped as already seen, already in People, or outside your filters` : ""}.
      </p>
    );
  }
  if (param(params, "found") === "0") {
    return (
      <p className="banner banner-warn" role="status">
        No post links found. A post link looks like https://x.com/name/status/123.
      </p>
    );
  }
  if (param(params, "imported")) {
    const failed = count(params, "failed");
    const already = count(params, "already");
    const retry = param(params, "retry").split("\n").filter(Boolean);
    return (
      <div className={failed > 0 ? "banner banner-warn stack-sm" : "banner"} role="status">
        <p>
          Added {plural(count(params, "imported"), "post", "posts")}.
          {already > 0 ? ` ${already} already in Discover.` : ""}
          {failed > 0
            ? ` ${plural(failed, "link", "links")} could not be read. They are back in the box below to try again, or add each one by hand:`
            : ""}
        </p>
        {retry.length > 0 ? (
          <ul className="dc-failed">
            {retry.map((url) => (
              <li key={url} className="truncate">
                <Link href={`/people?add=manual&url=${encodeURIComponent(url)}`}>{url}</Link>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
  const personId = count(params, "accepted");
  const person = personId ? getPerson(personId) : null;
  if (person) {
    return (
      <p className="banner" role="status">
        Added @{person.handle} to People with the post ready.{" "}
        <Link href={`/people/${person.id}`}>Open their card</Link>
      </p>
    );
  }
  return null;
}

/** Posts left out because their author is blocked, in one line. */
function BlockedNote({ params }: { params: Params }) {
  const links = count(params, "blockedLinks");
  let text = "";
  if (param(params, "blocked") === "1") text = "That account is blocked, so it was not added.";
  else if (links === 1) text = "1 link was from a blocked account and was skipped.";
  else if (links > 1) text = `${links} links were from blocked accounts and were skipped.`;
  if (!text) return null;
  return (
    <p className="banner banner-warn" role="status">
      {text}
    </p>
  );
}

function ScanForm({ on }: { on: boolean }) {
  return (
    <form action={scanNow}>
      <SubmitButton label="Scan now" pendingLabel="Scanning..." className="btn btn-primary" disabled={!on} />
    </form>
  );
}

function EmptyNew({ topics, scanOn }: { topics: string[]; scanOn: boolean }) {
  return (
    <div className="empty">
      <p className="strong">Nothing to look at right now.</p>
      <p className="small">
        {scanOn ? "Press Scan now to search X for fresh posts on your topics, or paste" : "Paste"} post links you
        found yourself. ACC ranks them so the best ones to reply to come first.
      </p>
      {topics.length > 0 ? (
        <div className="row dc-search-links">
          {topics.map((topic) => (
            <a key={topic} className="btn btn-sm" href={searchUrl(topic)} target="_blank" rel="noreferrer">
              Search X for {topic}
            </a>
          ))}
        </div>
      ) : (
        <Link href="/settings">Add your topics in Settings</Link>
      )}
      <Link href="/discover?bulk=1" className="btn btn-sm">
        Paste links
      </Link>
    </div>
  );
}

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const tab = tabOf(params);
  const scanOn = xSearchStatus().on;
  const bulkOpen = param(params, "bulk") === "1";
  const candidates = listCandidates(tab);
  const selectedId = Number(param(params, "c")) || (candidates[0]?.id ?? 0);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Discover</h1>
          <p className="page-sub">Posts worth a reply, best first. Accept the ones you want to answer.</p>
        </div>
        <div className="row">
          <Link href={bulkOpen ? "/discover" : "/discover?bulk=1"} className="btn">
            Paste links
          </Link>
          <ScanForm on={scanOn} />
        </div>
      </div>

      {scanOn ? null : (
        <p className="banner banner-info">
          Scan is off. Add <span className="mono">X_BEARER_TOKEN</span> to <span className="mono">.env</span> and
          restart ACC to search X from here. Paste links works without it.
        </p>
      )}

      <Outcome params={params} />
      <BlockedNote params={params} />
      {bulkOpen ? <BulkBox initial={param(params, "retry")} /> : null}

      <nav className="tabs" aria-label="Found posts">
        {TABS.map(({ status, label }) => (
          <Link key={status} href={tabHref(status)} className="tab" aria-current={status === tab ? "page" : undefined}>
            {label} <span className="count">{countCandidates(status)}</span>
          </Link>
        ))}
      </nav>

      {tab !== "new" ? (
        <DecidedList candidates={candidates} status={tab} />
      ) : candidates.length === 0 ? (
        <EmptyNew topics={getProfile().topics} scanOn={scanOn} />
      ) : (
        <Triage candidates={candidates} selectedId={selectedId} now={new Date()} />
      )}
    </div>
  );
}
