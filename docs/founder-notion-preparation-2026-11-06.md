# Exact-page Notion intelligence connection — November 6, 2026

CODE ONLY; NOT ACTIVATED. No service restart, live Notion/OAuth request, real
credential read, AI/X call, live database write, permission installation, allowance
change, migration, deployment or merge. Only synthetic fixtures were used. The
full engineering playbook remains unavailable locally; it was not read. Repository
rules, current source, intelligence implementation and activation evidence were
used. The separate desktop/agent Notion connector was not called or reused.

## What is prepared

The existing founder app has optional Notion controls in its existing source
manager, on onboarding/TODAY. No new application, chatbot or navigation was built.
Controls are absent without a separately code-pinned Notion deployment review.

The only permitted page bodies are:

1. 40e8dd86df1b81d8b08bd95943c6cbad — ACC Intelligence Playbook.
2. 4108dd86df1b81a9afaad3a0046f36c4 — Active Writing Intelligence.
3. 40c8dd86df1b81f7a6ccdbff0ee283df — Approved Marketing & Relationship Decisions.

UUIDs are normalized, not broadened. No descendant, linked-page, database-wide or
workspace-wide search, attachment read, private writing example or edit-history
read is permitted. A new page needs a separately reviewed allowlist change.

### App-specific authorization

PreviewNotionMCP reuses the existing fixed-host token/RPC/TLS/tool implementation
and DPAPI persistence. Its 8023 PKCE entry points use:

    http://127.0.0.1:8023/api/founder-intelligence/notion/callback

Client display name: ACC Founder Intelligence — 8023. The production adapter's
8012 callback and source files were not changed. The existing dynamic registration
path is reused; no client secret or copied desktop credential is requested.

Authorization is bound to the selected founder owner, exact browser session,
PKCE verifier/challenge, one-use state, expected workspace UUID, source permission
revision and expiry. Duplicate/interrupted Connect commands do not automatically
repeat registration. Callback codes/state/tokens are not logged. OAuth completion
checks workspace and tool availability, but does not fetch a page body.

The dedicated future vault is notion-intelligence.dpapi in the existing protected
preview directory. It is separate from X, OpenAI and 8012 credentials. Startup and
local status never load it. DPAPI load/save is permitted only in the explicit
foreground callback/refresh fence. New permission revisions bind out old tokens;
disconnect withdraws local use, without secretly calling provider revocation or
deleting historical records. Provider-account access can be separately revoked in
Notion by the founder. Real token storage/decryption has not been exercised here.

The provider OAuth request uses the existing `default` scope. It must not be
advertised as a provider-level three-page/read-only token. The UI states this;
ACC separately enforces metadata checks and exact-page fetches. Its preview client
refuses search, writes, unknown tools, extra fetch options and other page IDs before
RPC. The founder must reject an unacceptable provider consent screen.

### Narrow network boundary

The 8023 isolation layer optionally composes a separate Notion fence. It permits
only mcp.notion.com:443, current scoped DNS results, standard TLS, no proxy or
redirect, at most32 connections and45seconds per explicit foreground action.
The existing OpenAI key/transport gate, X restrictions, loopback binding, denied
reverse DNS and database isolation remain enforced. No global DNS exception was
added. With no reviewed deployment/action the fence denies access.

### Revisioned synchronization and retrieval

The existing RevisionCache/NotionSync remain the persistence/retrieval foundation.
No SQLite schema is added. A protected cache directory must already exist; startup
does not create it or change ACLs. Permissions and revocations are versioned there.
Private context/POSTS history is not copied into shared methodology records.

The founder chooses Sync explicitly. It fetches exactly three page bodies, retaining
hashes, edit revisions, local check times, coverage and bounded research metadata.
Each body is bounded to512KiB within the existing1MiB MCP response ceiling; up to1000
recognized record headings per page are allowed. Oversize/incomplete/denied/unknown
results are reported rather than silently truncated or replaced with old content.
There is no idle poller, startup fetch or background AI request.

New DK/M headings inside these permitted pages are discoverable research, always
research_pending/non-production-eligible, regardless of body text saying approved.
Unrecognized formats and linked child pages are not automatically ingested. The
original81-source/102-card catalog is unchanged; discovery does not promote it.

Freshness is five minutes, bounded by the founder's1–7day source grant and the
operator's deployment expiry. Source freshness uses local check time, not edit
time alone. Local disconnect invalidates use immediately; remote revocation or
edits become known at the next explicit Sync, or eligibility expires with the
freshness window. There is no claim of instantaneous remote change detection.

The existing six decisions/six bounded writing applications can be reviewed in the
same source panel after a complete fresh sync. Their text is shown alongside exact
Notion source hashes/revisions and links. The founder must verify that those
unchanged texts still match the authoritative pages before rebinding. Nothing is
automatically rewritten or approved from free-form Notion text. Obsolete/new
teachings need a separately reviewed mapping/release; this UI cannot approve all
research cards or silently turn new methods into policy.

A reviewed live binding is a separate explicit source authorization, not renewal
of a manual Markdown excerpt. An expired manual excerpt is still excluded from
SourceContext. Only a fully reviewed live binding with exact current hashes may
independently provide its bounded application text. Revoking/expiring that live
grant excludes it and blocks stale request/history/draft reuse.

When configured, the existing TODAY intelligence selector uses the same sync
object. Prepared requests include sync state, hashes, source revisions, approval
bindings and reasons. Send performs local exact-request/freshness checks; it does
not silently refresh pages after consent. A changed/revoked source invalidates the
prepared request before spending. Customer prose remains ACC-branded. Snapshot
availability is distinguished from arbitrary live Notion tools or X connectivity.

The source panel exposes local connection state, permission expiry, source
revisions/hashes, per-page coverage/failures and the exact application review.
Opening/status refresh makes no provider call. Other owners, foreign origins,
missing browser sessions, stale manifests and missing CSRF consent are rejected.

### Future writing examples

The connection purpose is founder_shared_intelligence_only. Writing-example and
edit-history authorization are explicitly false. Those purposes/extra pages cannot
be supplied to Connect. Existing owner-scoped file source permissions, personal
conversation history and POSTS edit/approval records remain independent. Future
Notion voice examples need their own source/purpose authorization and review;
researcher examples are not treated as the founder's authentic writing voice.

## Focused offline evidence

17 new Python cases passed across focused runs:

    python -B -m unittest tests.test_founder_notion_connection -v

Five new browser-control fixtures passed:

    node --test tests/test_founder_notion_controls.js

Coverage: disabled/status-only operation, strict deployment/owner/purpose scope,
8023 callback and actual PKCE challenge, wrong browser/state/workspace, expiry and
callback replay, incompatible MCP tools, no page reads at OAuth completion,
three-page-only fetch, no search/descendants, pending research, exact application
review, changed/stale/denied sources, disconnect, interruption, encrypted-store
fencing with mocked DPAPI, bounded transport and runtime audit composition.

Actual HTTP route fixtures verify session/origin/owner/CSRF checks and unchanged
synthetic conversation/allowance bytes. A TODAY prepare fixture receives a reviewed
Notion-backed PPP application; disconnect then blocks Send before transport,
credential access or spending. No real pending founder turn is created.

Two existing manual-source withdrawal/transitive-history regressions were rerun
specifically because the independent live-grant branch changed; both passed.
The previous23-test intelligence suite and other broad suites were not repeated.
Python syntax/whitespace and changed JavaScript syntax checks passed.

Preservation comparison: named existing preview allowance/review/request/access/
manifest/policy/installation/launch controls, original catalog and seed approval
mapping matched their pre-change file checksums. No real owner database was opened
or browser/health request made. The unchanged8012 adapter SHA-256 remains
3bcee24c981d53b1711d0291f2149128b2faa6368e588800705a0b7cf126f17d.

## Exact files changed

- tools/founder_onboarding/notion_connection.py (new)
- tools/founder_onboarding/notion_transport.py (new)
- tools/founder_onboarding/static/notion-intelligence.js (new)
- tools/founder_onboarding/runtime.py
- tools/founder_onboarding/daily_marketing.py
- tools/founder_onboarding/intelligence.py
- tools/founder_onboarding/intelligence_sync.py
- tools/founder_onboarding/static/source-context.js
- tests/test_founder_notion_connection.py (new)
- tests/test_founder_notion_controls.js (new)
- docs/founder-notion-preparation-2026-11-06.md (this report)

## Future founder steps — after separate activation

1. Open TODAY's existing Sources you permit ACC to use, then Live Notion intelligence.
2. Supply/confirm the non-secret expected Notion workspace UUID; page IDs are not
   workspace IDs. Review the fixed three pages, purpose and permission duration.
3. Check the permission confirmation and click Connect Notion. Inspect the actual
   provider consent screen; authorize only if acceptable. ACC verifies the returned
   workspace rather than guessing it from page URLs.
4. After the8023 callback, explicitly click Sync these three pages now. Inspect
   complete/stale/partial status and revisions. OAuth itself imports no page bodies.
5. Review existing application bindings against those current source revisions.
   Confirm only unchanged accurate texts. Do not confirm obsolete guidance.
6. A subsequent genuine TODAY question can use eligible context. Any model Send
   remains subject to separate active AI allowance and exact in-app consent.

## Approval/configuration still required

No connection review, grant, vault, cache directory or authorization is installed.
Future deployment uses a new code-pinned, founder-only ceiling, with explicit
expiry within7days, exact canonical page IDs, purpose, owner manifest and cache path:

    --notion-intelligence-review <PROTECTED_NEW_REVIEW_JSON>
    --approve-notion-intelligence <EXACT_ENABLED_REVIEW_DIGEST>

It requires the existing --resume and source-context or daily-marketing mode, and
cannot mix with frozen evaluations/fixtures. Activation must separately approve
the protected cache directory's creation/access controls, dedicated OAuth vault
use, narrow network fence and at most the separately authorized8023 restart.
Neither 8012 nor its adapter/credentials/policies are changed.

New code pins require a reviewed runtime binding. If retaining daily-AI mode, its
code-bound allowance may also need an explicitly approved binding-only metadata
revision, preserving tickets/limits/expiry. None was performed. Expired allowances
must not be automatically renewed or repurposed. No current allowance is changed.

The expected workspace UUID is still a founder configuration input. Hosted Notion
dynamic registration, acceptance of this loopback callback, OAuth grant breadth,
and compatibility with the existing adapter's get_self/get_tool_access/fetch
contract remain unverified because live calls were prohibited. Missing tools or a
wrong workspace fail closed before fetching pages; no fallback to the desktop
connector is attempted. Automatic propagation of newly approved teachings also
requires an authoritative structured approval/reviewer contract, not a free-text
heading. No live connection or source freshness is claimed by this preparation.
