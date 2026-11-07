# Contextual LEARN — October 28, 2026

> October 28 activation update: the separately approved five-table native-later activation, narrow write scope and guarded offline restart are complete. See [activation result](learn-context-activation-result.md). Earlier pending-activation statements below are historical. Research and cross-owner BUILD remain disabled.

Code-only implementation and focused offline verification in the existing integrated ACC application. Genuine-data activation, real research and founder acceptance are NOT complete. No new preview or founder exercise was created.

Worktree: C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0, branch codex/acc-posts-phase4b-integration. HEAD f066bbc8961a936ebc728a3068374937ad1fe1b8 remains unchanged. The founder-confirmed October 26 [two-part architecture](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300) and current [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6) governed this work. No Notion status was marked founder-accepted or launched.

## Existing behavior reused

Legacy cited LEARN runs/recommendations, real recommendation IDs/URLs, the existing reading UI and exact-position/event ledger, native V2 conversation identities, source metadata conventions, strict local HTTP/JSON validation, revision fences and four-owner routing were preserved. The old broad-history learn_context/run_learn provider path was deliberately not used: it can collect recent memory/daily/BUILD context beyond the selected question. No processing.py, db.py, reading.py or POSTS generator was rewritten.

## Connected product workflow

The existing LEARN screen links to contextual learning. Native Brain Dump and BUILD project views have source-specific entry links. Routes are #learn/context, #learn/context/from/brain_dump/<id>, #learn/context/from/build/<id>, and #learn/context/activity/<id>. There is no replacement Brain Dump entry form or synthetic conversation copy.

A person starts from a direct learning question or chooses saved user messages from an existing local native conversation/permitted local project discussion. They review exact words, IDs, sequence and timestamps, then grant separate local LEARN consent bound to the source hash. Retaining a conversation, permitting POSTS, reading a project or approving style does not imply this consent, and local LEARN does not imply external transmission.

The activity retains the original question, self-reported knowledge, intended next step and source snapshot. Append-only events preserve question/knowledge corrections, notes/unresolved questions, resource/opportunity decisions and approved local handoff packets. Users can save/reject/select resources and explore/select/reject opportunity directions. The current view uses newer explicit corrections while retaining originals/history. No opened page, recommendation, note or selected resource marks reading complete.

Exact selected user words reach the new research request boundary. Assistant messages, unrelated conversations, broad memory, connected BUILD evidence and other owners are excluded. Appended corrections invalidate current source authorization conservatively. Permission renewal requires a new reviewed hash; withdrawal blocks new use and redacts retained source words from the activity response. Stale findings cannot drive new decisions/handoffs after a changed question or permission. Regranting permission does not resurrect an old approved packet.

The two parts are displayed together: specific knowledge gaps/resources with why-now explanations, and evidence-attributed real-world possibilities covering identity, problem, audience, offering, distribution, business model and earning pathway. Unknown fields stay unknown. Revenue distinguishes unknown, reported claim, estimate and demonstrated evidence; demonstration requires supplied primary evidence classified for that claim. Suggestions never guarantee income.

## Honest research boundary

Normal startup has no live research adapter, no credentials and no external request path for this capability. A deliberate local check preserves the user's question and optionally selected existing saved citations; their current relevance/content are labelled not independently checked. It returns research unavailable and invents no new businesses, links or earnings. The local gap is the user's explicit question/next-step evidence need, not a claim of AI understanding.

Mocked research is server-owned injection in automated fixtures only. Its results are visibly marked MOCK/not real research. The response contract separates supplied retrieval evidence from model interpretation, validates URLs and exact quotations, requires resource-to-gap relevance, rejects invented source IDs/quotes, and prevents revenue claim promotion without the required evidence classification. Verified-evidence metadata requires dated original passages. These structural checks do not prove semantic entailment, relevance, business viability or real source truth. No actual external resources/businesses were researched.

A production research adapter remains an unimplemented integration dependency. It needs a separately reviewed model/tool, privacy/transmission contract, source-verification method and enforceable request/token/tool budget before connection. The old daily LEARN provider and native Brain Dump allowance are not authorization for it. No frontend/API parameter can enable the fixture provider or external transmission; allow_external=true is refused before research.

## Storage prepared, not activated

Five additive tables in contextual_learn.STATEMENTS:

- learn_context_features
- learn_context_activities
- learn_context_permissions
- learn_context_events
- learn_context_runs

The explicit migrate(con) uses one savepoint, retains global schema v9, and is never called from Database initialization or an HTTP request. Existing data/schema survive populated synthetic migration and injected-failure rollback. Source conversation/project FKs, immutable original/request/result records, append-only permission/event history, request identity hashes and revision CAS preserve continuity. Concurrent same-ID research reserves once; pending/failed work is never automatically resent.

The guarded owner adapter recognizes a separate learn_context_write scope only for native owners; no genuine receipt gained it. SQL grants under that future scope cover only these activity/permission/event/run tables, with feature-marker writes and destructive/schema operations denied. Other source/BUILD/POSTS/reading scopes are unchanged. Complete feature storage and its version are checked before requests. Uninstalled storage reports unavailable rather than creating it.

Exact later activation approval required: a fresh verified durable backup of persistent native-later, reviewed five-table additive transaction preserving v9/source/draft/consent/checkpoint/revision data, only learn_context_write for that owner, newly pinned code/schema receipts and one guarded offline restart. No reading-table activation or research/provider permission is implied. This task performed none of those actions. Current code hashes differ from active receipts; do not bypass the protected startup or use legacy run.py to activate the code.

## Precise remaining integration boundaries

BUILD source selection works in the existing single-database application contract and was verified with synthetic local project discussion. In the genuine four-owner runtime, BUILD belongs to strictly read-only history. Native owners cannot read it or persist a cross-owner activity, and history cannot be granted the new LEARN write scope. No original-history write or silent owner merge was introduced. A separately approved, source-owner-verified, freshness/revocation-aware BUILD-to-LEARN packet/consumer ownership contract is needed. Native source activities and direct questions do not depend on that change.

Existing saved legacy recommendations link into the exact old reading route when reading storage is available. A newly discovered contextual-only resource is not silently inserted into learn_recommendations or disguised as a manual source. Its reading-registration consumer is not connected yet; original reading progress is preserved.

BUILD/POSTS/PEOPLE handoffs are explicit approved local packets with source hash, IDs, timestamps, permission revision, exact selected finding and evidence. They are labelled destination not connected and cause no destination creation, contact, publication or transmission. Consumer contracts for these new LEARN findings are missing; a packet is not presented as a working cross-feature action. Existing native source-side handoff tables were not lazily installed or treated as destination activities.

## Focused verification

23 distinct Python checks passed: 20 new contextual LEARN checks and three directly affected existing source/owner/reading HTTP bridges. Tests cover exact selection and independent consent, local direct/native/BUILD entry, resources/opportunities and decisions, saved citations, unavailable research, bad links/quotes/revenue promotion, missing sources, corrections, withdrawal/renewal, stale packets/findings, concurrent duplicate requests, immutable history, populated v9 migration/rollback, wrong owner/scope, strict HTTP statuses and source safeguards.

One new test starts the existing integrated handler in a test-owned subprocess, saves a narrower corrected question and exact unresolved note, stops only that test process, and reopens the SAME disposable SQLite file through a second process. The complete saved activity matches exactly. This is automated process durability evidence, not founder acceptance or another preview.

26 meaningful JavaScript checks passed: 13 new controller/rendering/actual-router cases; 12 selected existing native/writing router cases; one exact existing reading-router case. The broad-pattern runner also reported a no-matching-test file as a pass; that file placeholder is excluded from this count. Coverage includes preview/consent, no generation on load, failed delayed responses preserving text, request-store failure preventing writes, source/question changes invalidating consent, note preservation across correction save, actual installed/uninstalled routing, navigation failure/same-ID retry, stale mount guards and explicit reading integration boundaries.

Initial new DOM test helpers missed underscore attributes and status paragraphs; these helpers were corrected, and final tests passed. A missing-storage/busy-source GET error mapping was made explicit (503/409 instead of a generic read error) and directly tested. No unresolved failures.

Logs: .test-tmp/contextual-learn/python-new-final.txt, python-final.txt (existing bridges), migration-final.txt, http-errors-final.txt, javascript-final.txt, javascript-bridges.txt and javascript-reading-bridge.txt. Syntax and diff checks passed. No unrelated broad suite, founder check or paid/provider call was run.

## Preservation and runtime

All four genuine database file identities, sizes and modification times match the pre-task metadata baseline. No genuine database was opened, queried, copied or migrated by this task. Original POSTS, paused BUILD and paused Brain Dump worktree branches/HEADs/statuses remain unchanged. Genuine receipts/backups/permissions were not altered. No API-key access, external research/ingestion, commits, merges or deployment occurred.

The guarded app is still PID 11652 at http://127.0.0.1:8012/#posts, original manifest 9bf6b0745bdbff3e5079e9808be15c43cdda341728b3dea3fdaca2ff8b7f0f78, offline. It was not restarted. Public in-memory config/catalog checks only were used. The new UI module loads lazily only when backend capabilities permit it, so refreshed old-host pages show an honest activation boundary rather than requesting an unavailable new script. Existing POSTS remains active; new contextual LEARN is not active on genuine stores.

## Files

New: src/contextual_learn.py, src/learn_context_sources.py, src/learn_context_research.py, src/learn_context_http.py, src/static/contextual-learn.js, tests/test_contextual_learn.py, tests/test_contextual_learn.js, this report.

Updated: src/server.py, src/owner_database.py, src/storage_owners.py, src/owner_routes.py, src/static/app.js, src/static/storage-owners.js, src/static/native-brain-dump.js, src/static/styles.css, tools/serve_shared_writing.py and README.md. Earlier unfinished work is preserved.

Single next milestone: review and separately authorize the bounded native-later contextual LEARN activation above, keeping research and BUILD cross-owner access disabled. That enables the real local source/question/history loop without misrepresenting mocked discovery as real research. Research and destination integration remain subsequent explicit dependencies; no writing-quality evaluation was requested.
