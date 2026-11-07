# Long Post + Newsletter owner integration — October 27, 2026

> October 28 update: the separately approved native-later storage activation and guarded offline restart are now complete. See [activation and verification report](acc-writing-formats-activation.md). The earlier boundary below is historical; real AI remains disabled.

Code implementation and focused offline verification are complete. Genuine storage activation and real-AI writing quality are NOT complete. No founder browser exercise or quality evaluation is requested.

Scope: existing posts-phase4b-rehearsal/action-creates-clarity-v0 worktree, branch codex/acc-posts-phase4b-integration; HEAD f066bbc8961a936ebc728a3068374937ad1fe1b8 unchanged. Existing uncommitted work is preserved. Followed the current [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6) and [Product Architecture](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300), with the founder's attached autonomous Long Post then Newsletter request taking precedence over historical sequencing. No Notion completion status was changed.

## Reused and completed

Existing writing_long and newsletter services, prompts, provider adapters, schemas, migrations, controllers and common editor already implement the substantive formats. They were reused rather than rebuilt. The missing work was in the protected four-owner host: format generation was never dispatched there, completeness checks looked for only one table, and UI links led into unavailable storage.

The guarded handler now dispatches the existing Long Post and Newsletter services with explicit owner selection and installed-format/write-scope checks. Services bind to individual owner database adapters, not a shared or fallback database. Server-owned mock transports are test injection only. Existing bounded provider adapters can also be supplied explicitly per owner; their controller database must be that exact owner's adapter, their two stage ledgers must be distinct and cannot be source databases, and Long Post/Newsletter allowances cannot share ledgers. Unknown owners, wrong-owner bindings and mock/AI mixing fail before dispatch. No request parameter or startup flag can construct or arm these adapters. The ordinary guarded host supplies neither evaluation mapping and refuses paid generation before batch/draft writes. Its external-network prohibition is unchanged.

Long Post: review an existing native saved conversation; grant separate POSTS content permission; select exact user-message spans and optional permitted style; review three topic suggestions; choose one; review and separately permit one substantial draft; reuse the existing editor, save/reopen, duplicate, revision fencing and provenance. Selecting/opening/refreshing does not generate. The native-only topic catalog excludes legacy daily conversations instead of implying V2 integration. Existing 20,000-character editing and generation limits remain unchanged.

Newsletter: current readiness requires both 72-hour editorial due state and at least three distinct eligible, authorized saved V2 conversations in the selected owner. Three messages in one conversation still count as one. Select the conversations and exact user words; review three source-grounded topic choices; choose one; separately review/consent to one issue. Successful issue creation advances the cycle; topics, failures, insufficiency, edits and duplicates do not. Existing outline/questions, source evidence, selected-topic persistence and 40,000-character editor are reused. Insufficient material retains an outline/questions without a fake issue. No sending, publishing or scheduler was added.

Both workflows retain the accepted user-message hash/revision/correction fences and opt-in reusable style controls. Tests verify revoked or changed sources cannot dispatch or save pending outputs; assistant/unselected/other-owner material is excluded by the existing resolver. Newsletter never pools conversations across the two owners to reach three.

## Storage readiness and honest UI

New writing_format_storage.readiness checks all ten base POSTS tables plus feature version 1, all three Long Post tables plus version 1, and all four Newsletter tables plus version 1. Incomplete or missing dependencies do not advertise readiness. This helper only inspects the adapter's already captured metadata; it does not open, repair or migrate a database.

The existing three-section workspace and actual router now receive owner capabilities. Missing format storage shows a specific activation boundary rather than a broken generation link. Direct Long Post URLs can still review the shared source/consent, but do not mount its generator while storage is absent. Newsletter's uninstalled view performs no source fetch and says eligibility was not checked; it never invents a 0/3 count. Installed Newsletter still shows the real Not ready: X/3 count and cycle condition. Draft/history layout, old URLs and editor behavior were not redesigned.

## Exact genuine-data activation boundary — NOT PERFORMED

Neither persistent native owner currently has these format contracts. For one explicitly approved owner, the existing additive migrations are:

- writing_long.migrate: long_post_batches, long_post_drafts, long_post_selections; 19 CREATE objects including required lineage/provenance/namespace triggers; long_posts feature version 1.
- newsletter.migrate: newsletter_batches, newsletter_batch_sources, newsletter_selections, newsletter_drafts; 27 CREATE objects including constraints, cycle uniqueness and lineage/provenance/namespace triggers; newsletter feature version 1.

Order: existing ten-table native POSTS contract, then Long Post, then Newsletter. Global schema stays v9. These migrations and their failure rollback preserve populated old records/schema in disposable tests. Namespace triggers are added on relevant existing writing tables; no old table is rebuilt and no existing rows are rewritten. No LEARN/native/BUILD schema activation is required.

Existing writing_write is the relevant named scope, but installing these seven genuine tables and enabling that scope for the new formats still requires explicit founder approval. No additional content-read permission, source consent or external permission follows from storage activation. History and founder-writing stores need no format migration. Never use the broad private_storage.activate path for this bounded change: it also activates unrelated reading storage.

The smallest next step is approval for a fresh verified private backup and narrowly transactional activation of these seven existing format tables on persistent native-later, preserving original owner mappings/scopes and all source/draft/consent/revision data; then repin reviewed code/schema receipts and perform one guarded restart with AI still disabled. A preflight must confirm exact current identities, complete dependencies, frozen SQL and rollback safety before any write. This approval has not been granted here. Apply nothing to native-early unless it is separately included in that approval.

New code hashes no longer match the active prior receipts. They were deliberately not repinned; the safe startup must refuse a restart against those old pins. The existing PID continues running its previously loaded Python host; refreshed static screens include the new honest unavailable states. This is not a claim that the new Python dispatch is active on genuine storage. Real provider activation additionally needs separately approved per-owner ledgers/policy and a scoped network/credential pathway; none was enabled. No pricing estimate or writing-quality acceptance was renewed.

## Automated evidence

34 distinct Python tests passed:

- 16 tests in test_owner_writing_formats: actual guarded HTTP routes, per-owner service/storage contracts, topic choice, generation, idempotency, source review/consent, revision/edit/duplicate/reopen/export, all three formats in common history, distinct-source/cycle gates, outline-only insufficiency, pending withdrawal/corrections, wrong/missing scopes, default-off refusal, exact-owner provider adapters with fake HTTPS and independent stage budgets, wrong-owner/mixed adapter refusal and unarmed adapters with no credential/transport use.
- 8 existing test_posts_handoff checks, 2 affected owner-routing checks, 4 populated-v9/rollback Long/Newsletter migration checks, and 4 disabled/fake-HTTPS provider checks. Two directly affected bridge tests were rechecked after final adapter wiring and passed; counted once above.

44 JavaScript tests passed:

- 40 in test_conversation_posts.js, test_long_posts.js, test_newsletter.js and test_writing_workspace.js, including four new unavailable/native-only regressions.
- All four actual-router delayed duplicate navigation/failure regressions selected from test_posts.js.

No unresolved failures. One initial new test incorrectly prepared its second request after changing the source; the test was corrected to prepare both format requests first, then revoke/correct. No product change was needed for that failure.

Synthetic tests use existing fixture facilities and local ephemeral HTTP servers; these are automated tests, not a new founder preview. Real-provider-path tests use FakeConnection and fictional credential callbacks exclusively. They exercise request assembly, selected-only payloads, separate exact consent, token/model/usage/provenance and durable ledgers; AI-mode fixtures are not actual AI output. No real keys, provider calls or charges.

Changed Python/JavaScript syntax and git diff --check passed. Logs and code-only DDL plan: .test-tmp/writing-formats-integration/. Long contract SHA-256: 88d32ca71c8aa4baae30beca1e4965a8286e9342c5cb0687aebc9cef935be985. Newsletter contract SHA-256: 1881146da7e6dbeebc9c648ed246692fa1894c1c31322258935724bd368ca109.

## Preservation and running application

All four genuine database file sizes, identities and modification timestamps match the pre-task baseline; none was opened or queried during this task. Earlier protected backups/receipts were not modified. Original POSTS, paused BUILD and paused Brain Dump worktree branches/HEADs/Git statuses match the preserved baseline. No migrations, genuine writes, permission expansion, provider activation, ingestion, commits, merges, deployment or publication occurred; Git index is empty.

The same PID 21132 remains bound to 127.0.0.1:8012. Public in-memory catalog/config checks confirm the original approved four-owner manifest and offline-only configuration. Existing app URL: http://127.0.0.1:8012/#posts. No restart or new application preview was performed.

## Files changed in this task

New: src/writing_format_storage.py, tests/test_owner_writing_formats.py, docs/acc-writing-formats-owner-integration.md.
Updated: src/owner_database.py, src/storage_owners.py, src/owner_routes.py; src/static/app.js, src/static/conversation-posts.js, src/static/newsletter.js; tests/test_conversation_posts.js, tests/test_newsletter.js; historical Long Post/Newsletter report links.

The one next milestone is the approval-gated private Long Post/Newsletter storage rollout described above. No new quality evaluation, unrelated capability or founder manual exercise was started. Complete ACC product acceptance, semantic grounding/distinctness and authentic AI voice quality remain unverified by offline fixtures.
