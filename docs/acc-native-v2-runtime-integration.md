# Native Brain Dump V2 runtime integration — October 27, 2026

Status: code integrated and focused offline checks PASS. No real-data startup, migration or founder acceptance. Work is in the existing posts-phase4b-rehearsal/action-creates-clarity-v0 worktree, branch codex/acc-posts-phase4b-integration, baseline f066bbc8961a936ebc728a3068374937ad1fe1b8.

## What is integrated

The actual native V2 prompt, response schema/parser, bounded memory selection, discovery/review ledger, saved-conversation storage methods and native renderer were reconciled from the paused Brain Dump V2 source. This is not a replacement scripted conversation engine or standalone preview. The current Notion Master Launch Checklist and the four-store ownership investigation remain the roadmap.

The existing ACC application handler now supports an explicitly injected NativeBrainDumpStore:
- Create/list/search native conversations, open by unchanged conversation ID, send exact user text, pause/save for later, reopen and explicitly retry a failed reply.
- A user turn is committed before response processing. Response-attempt IDs and discovery-review epochs fence stale results.
- Native context reads only valid native V2 records within that selected owner. Legacy daily, BUILD, connected context, external sources and POSTS guidance do not become native memory.
- Native discovery proposals remain tentative and source-linked; user review retains prior decisions and does not grant POSTS permission.
- Native conversations cannot be converted to daily sessions or BUILD conversations. Existing IDs, ordered message identities, timestamps and source words are retained.
- Real provider request assembly uses the actual V2 prompt and parser. All private runtime providers remain disabled; the actual native offline response says replies are unavailable and never pretends to recognize prior thoughts.
- Export includes the explicitly selected native owner and actual native conversations/discovery review history, with a scoped label excluding BUILD/connected-source export.

Today and History show native entry/resumption only when the handler reports an explicit native owner. The native renderer/recovery helpers are the original V2 modules; new controller glue connects them to the existing app router. Microphone capture and speech playback are disabled in this private offline native view. No browser audio service is started.

Browser text/recovery copies use the native recovery helpers and established draft key. No generation or conversation creation occurs on mount/refresh. Delayed/failed sends preserve unsent or late input, ambiguous delivery is checked without automatic resend, pause/navigation remain protected and a browser-storage failure blocks leaving unsent text behind.

## Storage and activation boundaries

NativeBrainDumpStore wraps the already-selected database object. It never discovers a database path, copies sources, initializes the ordinary Database, elevates the owner's SQLite authorizer or installs missing schema. An explicit owner identifier and the reviewed schema-9/native marker contract are required. Legacy/BUILD IDs are rejected even when they exist in the same database.

The source-native additive schema installer is present for synthetic fixtures or a future separately approved migration. No ordinary startup or guarded serve path calls it. Its source-local V2 schema does not allocate a new global SQLite version.

The existing private CLI still does NOT automatically select/attach a native owner. Existing activation receipts authorize only their earlier storage contract, not native source writes. Passing an existing POSTS-only SharedWritingDatabase into the native adapter cannot bypass its SQL restrictions; a focused test verifies source writes fail without changes. The POSTS-only host gained static asset registrations only; its API/SQL restrictions remain intact.

The four genuine files were not opened or modified in this milestone:
- Original ACC data/clarity.sqlite3 owns historical daily/legacy conversations, BUILD and saved LEARN records.
- Native evaluation dfd1eae0beb24839b515452f8f09b4f2 owns one native conversation.
- Native evaluation 31312cd534d046b8bdfaeb0d3247df51 owns two different native conversations.
- Founder acceptance e4fbef02d271461082211000a622d65b owns the founder source and two original/duplicate drafts.

No file is silently promoted to authority for all records. This milestone supports one explicitly bound native owner at a time; it does not introduce cross-database memory or consolidate these stores. Source recall remains owner-local. If native and writing storage differ, the screen does not offer a misleading same-store writing handoff.

The old Stage 1 plan remains untouched and scoped to the first evaluation file. Its recorded code hashes predate this integration, so it must not be reused as a complete ACC activation plan. Fresh owner-specific plans/backups and explicit approval are required before later genuine-data activation.

## Source reconciliation evidence

Copied byte-for-byte from the paused V2 src directory:
- brain_dump_conversation.py
- brain_dump_discoveries.py
- brain_dump_memory.py
- brain_dump_handoffs.py
- static/brain-dump.js
- static/discoveries.js

Their source/integrated SHA-256 equality is recorded in ignored .test-tmp/native-v2-integration-source-hashes.json. The paused source was read only. Native storage methods and schema were extracted from its db.py into src/native_brain_dump.py, with additional native-ID checks and explicit owner metadata. Only the three shared processing functions involved in conversation request assembly/offline response/response persistence were reconciled; BUILD branches and their authorization fencing were retained.

The handoff module is an export dependency so existing handoff decisions are not silently omitted. New LEARN/BUILD handoff producer controls and destination consumers are not enabled here.

## Exact verification results

24 Python checks passed:

python -B tools/rehearsal_tests.py test_native_runtime test_shared_writing.SharedWritingTests.test_loaded_reading_script_is_served_without_enabling_shared_reading_storage test_git_response_guard.GitResponseGuardTests.test_old_response_and_error_cannot_overwrite_a_newer_conversation_attempt test_git_response_guard.GitResponseGuardTests.test_atomic_persistence_rejects_revoked_revision_and_wrong_project test_git_response_guard.GitResponseGuardTests.test_unfenced_evidence_is_rejected_and_offline_response_does_not_use_it

This is 20 new native tests, one directly affected static registration check and three directly affected BUILD response-authorization checks. New coverage includes real existing app routes; exact text/IDs/ordering/timestamps; native owner/schema checks; legacy/BUILD rejection; atomic/idempotent native creation; pause/reopen; failed response then retry without another user turn; response-attempt/discovery-review fences; bounded native request assembly with a mocked transport; duplicate-key and invented-source rejection; owner-local recall; separate writing permissions; writing permission invalidation after a new native message with saved drafts unchanged; reading/native coexistence; export; and disabled providers/credentials/ingestion.

Actual process evidence: a synthetic native conversation was paused, opened in the real guarded application handler in a child process, resumed and continued. Only the test-owned process was stopped; another process reopened the SAME fixture. The exact previous and new turns persisted, while startup and read requests left its complete database fingerprint unchanged. No normal initializer/migration was used on process restart. The fixture connector is test-only and refuses paths outside .test-tmp.

19 JavaScript checks passed:
- node --test tests/test_native_runtime.js — 11 new native controller/actual-router checks.
- node --test --test-name-pattern="actual router" tests/test_posts.js tests/test_reading.js — four actual POSTS router tests passed; the unmatched reading file was not counted as a reading test.
- node --test --test-name-pattern="actual (app )?router" tests/test_reading.js tests/test_conversation_posts.js — four actual source/LEARN router tests passed.

The new checks cover no automatic requests on conversation mount, exact/later text during delayed saves, lost-response confirmation, uncertain-delivery recovery without automatic resending, pause failure, delayed destination navigation, navigation failure/reopen, refresh recovery, actual ACC native routing, pending-save route refusal and browser-storage failure.

The initial mocked request-assembly fixture omitted the existing required completed status; the envelope was corrected. A paused-view test incorrectly expected hidden draft text to be displayed rather than its recovery notice; it now verifies stored text and exact reopen. Neither failed run is counted as passing evidence. No accepted broad suite or founder browser checks were repeated.

Final logs: ignored .test-tmp/native-v2-integration-python.txt, native-v2-integration-js.txt, native-v2-existing-router-results.txt and native-v2-reading-source-router-results.txt. No real AI semantic-quality or founder acceptance is claimed.

## Files affected

New source:
src/brain_dump_conversation.py, src/brain_dump_discoveries.py, src/brain_dump_memory.py, src/brain_dump_handoffs.py, src/native_brain_dump.py, src/static/brain-dump.js, src/static/discoveries.js, src/static/native-brain-dump.js.

Updated source:
src/processing.py, src/server.py, src/static/app.js, src/static/index.html, src/static/styles.css, src/static/conversation-posts.js, tools/private_acc_host.py, tools/serve_shared_writing.py.

Tests/docs:
tests/test_native_runtime.py, tests/test_native_runtime.js, docs/acc-native-v2-runtime-integration.md, README.md.

No ordinary initializer, source database, Stage 1 artifact, paused worktree, commit, merge or deployment was changed.

## What can operate together and what remains blocked

In the existing application's tested synthetic configuration, native V2 saved-conversation continuation, separately authorized same-store POSTS writing sources/durable drafts and LEARN reading can coexist. Existing Short/Long/Newsletter implementations remain intact. The prior separate permissions still apply; native retention/discovery confirmation is not writing or external-transmission consent.

Existing Phase 4B BUILD logic was preserved and its affected response-authorization checks passed. BUILD mutations remain blocked by the guarded private host. The newer paused BUILD checkpoint workflow and the native LEARN/BUILD handoff destination consumer are not represented as integrated.

Full private daily use is still blocked by the missing explicit four-store ownership/startup binding and approved per-owner storage/write policy, plus the guarded BUILD route boundary. No database migration or data consolidation is a substitute for that runtime wiring. No genuine app was started.

The actual native engine's existing thinking state is displayed and never silently recovered by this adapter. A reply stranded mid-request after a process interruption may require a separately designed explicit recovery action; no broad startup recovery or automatic provider retry was introduced.

Smallest next approval: code-only explicit four-store startup/ownership dispatch and BUILD-safe route wiring, retaining all original IDs and consent/revision fences. Keep real-data activation, migrations and providers disabled until the exact resulting owner-specific backup/activation plans receive separate approval. This is not public-launch readiness.
