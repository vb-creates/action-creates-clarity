# Approved intelligence in daily TODAY — November 6, 2026

Code preparation only. The running 8023/8012 processes were not restarted or
queried. No model/X/Notion request, credential read, live owner-store write,
source-permission change, allowance change, migration, receipt installation,
deployment or merge was performed. Tests use disposable synthetic owners/pages.
The full engineering playbook is unavailable locally; it was not read. This task
uses the repository rules, existing implementation evidence, the preceding live
Notion review and the founder's explicit current implementation instructions.
No live Notion page was fetched in this implementation task.

## Authority and approval scope

The existing catalog-2026-11-05.json remains intact: 81 sources, 102 cards,
catalog SHA-256 c8aff16f1a924be9cc28dca6bbe620699f4e8a348708d8392a18ea492cd17605.
All cards remain research_pending and production_eligible:false. Complete source
transcripts, redistribution rights and complete evidence are not implied.

The new approved-applications-2026-11-06.json is an independently versioned
approval mapping, not a rewritten research catalog. Its text consists of bounded
ACC-authored paraphrases, not exact quotes/full Notion exports. It is restricted
to founder-test's personal writing workflow. Mapping entries identify their own
revision, content binding hash, authoritative Notion URL/revision, owners, scope,
rights and expiry. Product decisions do not invent a new timed owner-source
grant. A matching owner's expired/withdrawn imported Notion source still excludes
applications derived from that authority. No source permission was renewed.

Authority references from the preceding reviewed evidence:

- Writing: https://app.notion.com/p/4108dd86df1b81a9afaad3a0046f36c4
- Marketing decisions: https://app.notion.com/p/40c8dd86df1b81f7a6ccdbff0ee283df
- Research provenance: https://app.notion.com/p/40e8dd86df1b81d8b08bd95943c6cbad

Six product-decision entries cover:

1. Actual material before frameworks; supported personal voice and facts.
2. Four daily planned X posts, genuine optional fifth, three weekly long X posts
   Tuesday/Thursday/Saturday, 25 remaining short posts, separate Sunday newsletter.
3. Meaningfully different topic options before a new draft; founder chooses the
   topic, then one grounded draft. A chosen subject/revision need not repeat this.
4. Founder review of exact wording/revision; saved/approved/published remain distinct.
5. The six approved, optional writing applications, not all associated card claims.
6. The previously approved fixed weekly slot/framework rotation. This is guidance
   in conversation, not a new calendar, scheduler, ENGAGE feature or activity log.

The six application entries are PPP/M33; APAG/M83; PP, PAS and Pyramid as separate
restricted applications of M90; and BPAS as a restricted application of M92.
M90's PASTOR and other unrelated variants are not included. PPP retains the
unresolved exact written name of its first P. APAG permits relevant components,
not forced four-part short posts. BPAS does not imply public validation, audience
growth or newsletter results. Each application is bound both to the writing
authority and the founder-approved workflow authority. Original research
attribution and source IDs remain internal; customer prose remains ACC-branded.

The seed entries use the authority edit timestamps observed in the prior review.
They are labelled dated reviewed local snapshots, not currently verified live
Notion pages. Their full live page hashes are deliberately absent, not invented.
Live synchronization must establish exact source hashes before publishing a new
reviewed release.

## TODAY integration

DailyMarketingAI still rejects client-supplied research IDs. The parent research
selection remains empty because it must not activate whole pending cards.
Daily.snapshot then selects bounded approved applications and decisions on the
server and places them in research_approaches/approved_product_decisions.

Intelligence selects against the actual question, recognizes explicit aliases
including PPP, uses confirmed goals only as secondary ranking, and lets the model
see the existing permitted profile/interests/history/context. It can choose one
primary application, up to three explicitly requested applications, or none. A
generic writing goal cannot activate an arbitrary card. Explicit no-framework
requests and unavailable methods remain respected. The entire pending catalog
stays discoverable research, not an invisible set of approved teachings.

The unconditional APAG-unavailable sentence is removed. The prompt instead uses
the actual authorized availability and prohibits unprovided variants. A model
may honestly report using no supplied application; it need not fabricate use.
Other frozen research/evaluation serializers retain their original contract.

Exact request bytes contain mapping/catalog hashes, approval bindings, selected
authority revisions, reasons and sync coverage. Existing consent/matches checks
rebuild them before spending, credential access/dispatch and save. Context/source
changes fail closed; no reviewed prompt is silently replaced.

Saved diagnostics retain internal selection trace and an intelligence_context
envelope. The existing source-details panel shows that envelope and model-declared
references, alongside the existing permitted excerpt details. Existing AI details
show disconnected/stale/partial status. No onboarding/navigation redesign occurs.
POSTS carries the envelope in its existing source snapshot. Invalid dependencies
exclude affected assistant history and drafts from later transmissions, including
transitive dependencies. Original saved records and draft approvals are retained.

## Continuously maintainable synchronization foundation

Notion remains authoritative. RevisionCache is a derived cache, not a permission,
usage or private-conversation backup. Nothing creates a connection at import,
startup or on a timer. The normal controller creates NotionSync with no grant,
reader or persistent directory; it is disconnected.

The future separately approved SyncScope binds an owner, workspace, explicit page
IDs/kinds, revision, exact approval digest, expiry, freshness interval and byte
limits. A scope is not itself provider OAuth authorization. NotionReader reuses
the existing NotionMCP client, fixed transport and read-tool enforcement. It checks
workspace, fetch access and scope before/after retrieval. It does not perform
workspace-wide search, follow links to private pages, fetch attachments or enlarge
the allowlist. Existing pages can gain new records without permission expansion;
new page IDs require a separately reviewed scope revision.

Explicit refresh() fetches only allowed pages, hashes current content in memory,
records edit revisions/checked time, reuses unchanged metadata, and discovers new
DK/M record headings within allowed pages. New records remain research_pending,
not production-eligible, even if body text says approved. Only bounded card
metadata is cached; raw page bodies/transcripts are not persisted. Unknown formats,
truncation, unsupported records and rights/evidence gaps are not silently filled.

Persistent publication requires an existing directory and a privacy-check callback.
Snapshots are unique and immutable, with a hashed atomic head, expected-revision
check and exclusive publisher marker. An interruption before head replacement
keeps the previous complete snapshot. An interrupted publisher lock is never
automatically broken. A regressed cache head, wrong owner or hash mismatch fails.
Failed fetches withhold old material; partial/stale/disconnected states remain
inspectable. A changed source invalidates its old approval, even if a provider
returns an unchanged edit timestamp. Explicit withdrawal/expiry excludes it.

publish_reviewed_release() is a future operator-only boundary, not an enabled HTTP
route or an automatic page parser. It requires explicit approval of an exact
mapping+catalog digest and exact fresh source hashes/revisions within the current
scope. It cannot broaden owners or flip pending research cards production-eligible.
The selector can read this versioned data release from the cache without rewriting
Python or regenerating the browser research bundle. A withdrawn live release
cannot fall back to the old seed. Future catalogs use declared counts, unique
identities, source references and hashes instead of historic 81/102 assumptions.
The frozen research/evaluation loader keeps its original 81/102 contract.

This is a working offline pull/revision/retrieval foundation, not a claim that
Notion's current free-text approval wording can be trusted as a machine approval
registry. Newly approved application changes still need exact reviewed bindings.
Automating approval propagation requires a separately agreed authoritative Notion
review-record format and reviewer verification; a title/body saying approved is
insufficient. It does not require another one-time Markdown ingestion system.

## Focused verification

Only these new tests are run:

    python -B -m unittest tests.test_daily_intelligence tests.test_intelligence_sync tests.test_intelligence_details -v

They cover actual prepare/Send using mocked transport, application selection and
no-framework use, same-owner permissions, exact consent, source withdrawal/expiry,
changed approval invalidation before spend, provenance persistence, POSTS handoff,
transitive history exclusion, catalog growth, disabled sync, allowlisted Notion
adapter calls, partial/stale/expired scopes, interrupted publication, research-stage
discovery, exact reviewed data releases and existing details escaping/JavaScript.
No real model quality, live OAuth compatibility or founder usefulness is asserted.

Results: the first 21 new tests passed. Following the final failed-refresh lineage
correction, all 11 affected synchronization tests passed; the additional missing/
timezone-less revision regression also passed. This is 23 distinct new tests.
Python/JSON syntax and final-newline/trailing-whitespace checks passed. The existing
details fixture compiles the generated conversation JavaScript and exercises the
source-details rendering with escaped synthetic text. No old broad suite was run.

The named non-secret preview allowance/review/request/access/manifest/policy files
and original catalog matched their pre-change file checksums. No SQLite connection
or health/browser request was made against either running service in this task.

## Exact files changed

- tools/founder_onboarding/intelligence.py (new)
- tools/founder_onboarding/intelligence_sync.py (new)
- tools/founder_onboarding/knowledge/approved-applications-2026-11-06.json (new)
- tools/founder_onboarding/daily_marketing.py
- tools/founder_onboarding/conversation_ai.py
- tools/founder_onboarding/marketing_posts.py
- tools/founder_onboarding/source_context.py
- tools/founder_onboarding/evaluation_ui.py
- tools/founder_onboarding/static/source-context.js
- tests/test_daily_intelligence.py (new)
- tests/test_intelligence_sync.py (new)
- tests/test_intelligence_details.py (new)
- docs/daily-intelligence-integration-2026-11-06.md (this report)

## Separate activation and authorization still required

- Review the changed code/data dependency pins and preservation evidence, then
  separately authorize loading this code into 8023. Do not silently reuse the old
  binding digest or activate a spent/expired allowance. No new binding is installed.
- Separately approve the Notion workspace and page allowlist, owner/purpose,
  metadata retention, expiry and freshness limits, and private cache placement.
- Authorize an app-specific read connection and protected credential binding.
  Current 8023 network isolation still denies Notion egress. Existing MCP callback
  configuration targets 8012; it has not been copied, rebound or altered here.
  Callback/read-tool compatibility and narrow 8023 egress need separate review.
- Verify current authority hashes and review exact updated application bindings;
  changed pages cannot inherit the seed's approval automatically. New methods
  remain pending unless their specific applications are separately approved.
- Configure an explicit refresh trigger/cadence after permission. No background
  poller, live connector, webhook/public endpoint or sync UI activation is included.
- Any real AI send still needs a valid separately authorized allowance and the
  founder's exact in-app consent. This task makes no provider activation decision.

The r1/r2 artifacts, installed allowance/receipt/control files and original research
catalog are preserved. Preservation comparison in this task is file-checksum based
for those named non-secret controls; it is not a new live database integrity audit.
