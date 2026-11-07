# Four-store private routing and explicit reply recovery — October 27, 2026

Status: code-only integration complete; focused offline checks PASS. Genuine private startup/access activation is NOT performed. Existing integrated worktree only: codex/acc-posts-phase4b-integration, baseline f066bbc8961a936ebc728a3068374937ad1fe1b8. The current ACC Master Launch Checklist and prior ownership/native-runtime reports were consulted. No Notion completion state was changed.

## One app, four retained owners

The existing ACC application can now dispatch to four explicitly declared, physically distinct owners: one original history owner, two native V2 owners and one founder-writing owner. Files and records are not merged or copied into a replacement application database. The primary history owner must be declared; the evaluation folder classes cannot silently become primary. There is NO default active owner.

The same ACC page has an owner selector. Each data request must name exactly one owner AND the exact approved manifest digest. Missing/unknown/duplicate selections or an outdated manifest fail closed. A record missing from that owner is never searched in another store. Per-request ContextVar dispatch prevents concurrent requests from leaking between owners. The selected owner is returned in a response header, and exports are explicitly selected-owner exports.

An explicitly remembered browser choice is reused only for the same manifest. Changing owner is blocked while editors have unsaved/pending work. Delayed responses from the old owner are discarded. Existing deep-linked draft URLs resume after the first explicit owner choice. Native browser drafts and recovery queues are separately namespaced by owner, including when two stores contain the same conversation ID. Older unscoped browser recovery copies remain untouched; they are not silently assigned to an owner. No genuine browser storage was accessed.

## What operates together

- Original history: existing daily sessions, legacy conversations and saved LEARN runs/recommendations are readable from their own owner. The legacy conversation/session screens are read-only in this private mode.
- Native V2: both retained native owners use the actual previously integrated native engine, preserving conversation/message IDs, exact words, order, timestamps, reviews and owner-local recall. Creation/continuation/pause/reopen/retry/recovery require an explicitly approved native-write receipt. Memory does not cross database owners.
- POSTS: the existing durable editor, save/reopen, revision fencing, duplication and copying remain in place. Legacy founder drafts work with only their existing writing_drafts table; reads/duplication query only installed format tables. Missing or ambiguous IDs never fall through to another owner. Existing Short Posts source/voice permission routes remain available where their older native writing schema is already installed; retention/native write access never grants content or external transmission consent.
- LEARN: saved recommendations remain visible in the history owner. Reading APIs are available only for an owner with the actual seven reading tables/feature version installed, and recording requires a separate approved reading-write scope. No reading schema is created. The known original history database has not received that activation.
- BUILD: saved project list, project discussion and metadata can be opened from the history owner through the existing pure database read methods. Opening BUILD performs GET only; it does not create an exploration, refresh Git, discover Codex sources or ingest anything. Existing connected-source decisions/revisions are left unchanged and described as disabled in this mode, not revoked/disconnected.

BUILD/legacy mutation endpoints remain denied under every owner. They are not enabled merely because a database has a registered project, old connection permission or an owner selection. The existing generic BUILD response path can capture repository evidence before its AI branch; forwarding it blindly would violate disabled connected access. The newer paused checkpoint/handoff contracts are not imported or represented as active. This milestone therefore provides safe BUILD reads, not full BUILD editing.

AI generation, paid requests, external transmission and connected ingestion remain disabled. Native offline acknowledgements are honestly labelled; no scripted writing is installed as a substitute for AI. Long Post/Newsletter storage that is absent in a selected owner is reported unavailable rather than installed or simulated.

## Narrow thinking-state recovery

Recovery is explicit and native-only. Opening/reopening the app, selecting an owner, listing/opening a conversation and restarting never change thinking states.

The user chooses “Stop waiting; keep my saved message” and confirms cancellation of the displayed attempt. POST .../recover contains ONLY that attempt ID and the latest saved user-turn ID. Under BEGIN IMMEDIATE the native store requires:
- The selected owner and a valid V2 conversation.
- Status still thinking.
- The exact same response_attempt_id.
- The latest saved turn is the exact named user message.

Only that conversation's response status/attempt diagnostic/update timestamp changes to response_failed; message bodies, IDs, sequence and creation timestamps remain untouched. The same recovery request is idempotent after a lost response. Completed replies, wrong/latest-changed turns and newer attempts return a conflict. A late response or error from the cancelled attempt cannot save over a retry. No message is resent, no provider is called and no retry occurs automatically. Retry remains a separate user action. BUILD/legacy recovery is not authorized or enabled.

No new recovery table, global migration or broad startup recovery was introduced.

## Startup/access gates

New production components:
- src/owner_config.py — strict non-opening manifest parsing; exactly four roles; unique explicit paths/IDs; primary role declaration; pinned receipt digests; no config/credential import.
- src/owner_database.py — existing-file-only approved access adapter. Verifies a new owner-access receipt, owner/path/role identity, unchanged backup SHA-256, reviewed code hashes, schema digest, schema v9, integrity/FKs and required existing storage. Unknown feature versions refuse startup. No ordinary Database initializer, DDL, automatic repair or migration.
- src/storage_owners.py — explicit registry, capabilities and request-local database/native proxies.
- src/owner_routes.py — same application routes with role/scope checks, pure BUILD reads and selected-owner exports.
- tools/private_owners_runtime.py — separate four-source offline guard. Keeps the existing single-store guard unchanged. Only the four declared sources can be opened as SQLite; only those four sources and four explicit backup files can be accessed by the database-file audit guard. Credentials, journals, unrelated databases, external sockets, provider functions and ingestion remain denied. ACC_DB_PATH is an invalid sentinel rather than a source default.
- src/static/storage-owners.js — owner selection, manifest-pinned remembered choice, stale-response rejection and read-only views in the existing interface.

Each new receipt must bind owner, role, exact existing source identity, explicit backed-up file/checksum, schema/code hashes and allowed operations. Allowed runtime scopes are native_write, writing_write and reading_write, constrained by role and installed schemas. History has no BUILD/legacy write permission. SQLite authorizers deny deletes, DDL/ATTACH/index maintenance, FK disabling, feature-version changes and writes outside granted domains. The native adapter retains the selected owner's authorizer; no elevation is introduced.

The manifest includes every access receipt digest, so changing a receipt changes the required manifest approval. Startup has no default source or implicit owner. The old one-evaluation Stage 1 manifest/receipt shape is rejected before it can authorize these stores. NO genuine access receipts or four-store manifest were generated in this milestone.

Configuration-only command (does not open SQLite):
python -B tools/private_acc.py owners-check --manifest <explicit-ownership.json>

Prepared startup command, ONLY after separate backup/access-bundle and startup approvals:
python -B tools/private_acc.py serve-owners --manifest <approved-ownership.json> --approve-manifest <exact-manifest-sha256> --approve-private-use --port <approved-loopback-port>

This code path requires new approved owner-access receipts. It was exercised only with synthetic fixture receipts. Port binding is exclusive and occurs before owner database validation. No live URL is provided or claimed running now.

The receipt consumer is implemented; real receipt issuance/activation and preparation of the genuine backup/access bundle remain approval-required operations. Do not hand-edit receipts to bypass these gates. No source schema is installed by this command.

## Exact focused verification

23 Python tests passed:
python -B tools/rehearsal_tests.py test_owner_routing test_posts.WritingTests.test_http_workflow_exact_save_restart_duplicate_and_export test_posts.WritingTests.test_stale_save_and_duplicate_cannot_overwrite_or_fork_old_revision test_posts.WritingTests.test_duplicate_validation_and_atomic_insert_failure test_posts.WritingTests.test_mixed_ai_and_local_recovery_keep_per_candidate_modes_and_rationale test_shared_writing.SharedWritingTests.test_loaded_reading_script_is_served_without_enabling_shared_reading_storage

This is 18 new owner/recovery tests, four directly affected existing draft/provenance checks, and one affected static asset-registration check. The fixtures reproduce older schemas: history without new writing/reading tables, one earlier native writing schema, another native owner without writing tables, and founder writing with only the legacy draft table. All are constructed synthetic data, not copies of genuine databases.

Checks include explicit selection/digest enforcement, evaluation-primary rejection, identical native IDs in different owners, concurrent request isolation, GET-only BUILD/legacy reads with refresh functions set to fail if called, all BUILD/legacy mutations denied, exact legacy draft edits/revisions/duplicates without new tables, source permissions separate from native retention, unavailable reading storage, selected-owner export, source authorizers, invalid receipts, schema gates, recovery idempotency/conflicts/late workers, no implicit recovery on reopen, and providers/credentials/unlisted SQLite denied.

The actual serve-owners command ran in a temporary child process against four synthetic sources and four verified fixture backups. It required explicit selection and returned the correct original/native/writing records while leaving all source fingerprints unchanged on startup/GETs. The child was terminated and no persistent preview remains. No default database was created.

31 JavaScript checks passed:
- node --test tests/test_storage_owners.js — 9 owner-selection/API/BUILD/deep-link checks.
- node --test tests/test_native_runtime.js — 14 actual native controller/recovery/browser isolation checks.
- node --test --test-name-pattern="actual (app )?router" tests/test_posts.js tests/test_reading.js tests/test_conversation_posts.js — 8 directly affected existing router checks.

They verify explicit/no-default selection, unsaved/pending change prevention, manifest-bound remembered choices, fail-closed transient errors, stamped requests and stale responses, GET-only BUILD UI, read-only conversations, preserved draft URLs, native late text/navigation protections, confirmation-only recovery/no automatic resend, and owner-scoped browser recovery without consuming legacy unscoped text.

Logs are ignored .test-tmp/four-owner-routing-python-final.txt, four-owner-routing-js.txt, four-owner-existing-router-js.txt. The last added deep-link regression was run separately with the 9-test owner UI file. Python/JavaScript syntax and Git whitespace checks also pass. No unrelated full suite or founder browser exercise was repeated.

## Files changed in this milestone

New: src/owner_config.py, src/owner_database.py, src/storage_owners.py, src/owner_routes.py, tools/private_owners_runtime.py, src/static/storage-owners.js, tests/test_owner_routing.py, tests/test_storage_owners.js, docs/acc-four-owner-routing.md.

Updated: tools/private_acc.py, src/private_storage.py (code-hash coverage), src/posts.py (partial-schema reads), src/native_brain_dump.py (explicit recovery), src/server.py (recovery/static registration), tools/private_acc_host.py (existing native recovery allowlist), tools/serve_shared_writing.py (static registration only), src/static/app.js, src/static/index.html, src/static/native-brain-dump.js, tests/test_native_runtime.js, README.md.

No genuine database, real backup/Stage 1 artifact, paused source worktree, credential or private journal was opened or modified. No provider call, live ingestion, commit, merge or deployment occurred.

## Remaining blockers and smallest next approval

The four genuine databases remain separate and unactivated. No approved four-owner access bundle exists yet, so no genuine app was started. Fresh consistent backups, identity/schema/permission evidence and review of the exact four-owner manifest/receipt digests must precede private startup. Existing schemas already support native continuation and legacy draft editing without consolidation; new reading and long/newsletter storage still require their separately approved additive migrations where absent.

BUILD remains read-only until an explicitly scoped offline write/connected-access contract is approved; current safe routing does not claim full BUILD completion. Real AI remains disabled and no AI-quality/founder acceptance is asserted.

Smallest next action: approve ONLY preparation and verification of fresh private backups and a proposed four-owner access bundle for review—history/BUILD/LEARN read access, explicitly proposed native and draft write scopes, no migrations and no startup. Issuing/activating final access receipts and actual private startup require separate approval after that report.
