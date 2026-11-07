# Private ACC startup/storage handoff — October 27, 2026

## Status and scope

Implemented in the existing integrated worktree on codex/acc-posts-phase4b-integration, baseline f066bbc8961a936ebc728a3068374937ad1fe1b8. Code-only milestone; genuine-data activation is NOT performed or authorized.

The current Notion Master Launch Checklist was read, including the October 27 startup/storage blocker and the paused native Brain Dump/BUILD handoff boundaries. The founder's current code-only authorization takes precedence over the checklist's earlier instruction to stop at a proposal. No Notion completion state was changed.

This is an explicit startup mode for the existing ACC server, UI, editor and reading routes. It creates no separate application, mock screen, default database or persistent test preview. The original POSTS-only shared host and ordinary startup implementation remain unchanged.

## New files and behavior

- src/private_storage.py: consistent-backup plan generation, exact-plan approval, one additive activation transaction, scoped SQLite permissions and a migration-free PrivateDatabase adapter.
- tools/private_acc.py: separate backup, activate and serve commands. Each requires explicit arguments/approval; there is no default database, implicit activation or live-provider option.
- tools/private_acc_host.py: existing application handler with narrow reading GET/POST routes added alongside existing bounded POSTS routes. Same static assets/editor. Honest private-mode notice and /api/private-status. Saved LEARN recommendations can be inspected and used through the existing reading workflow. Export is explicitly writing-and-reading only, not a full native V2 export.
- tests/test_private_handoff.py: focused offline contract, migration, route, guard and actual-process checks.
- docs/acc-private-startup-handoff.md: this implementation and operating procedure.
- README.md: entry point to this procedure.

No ordinary Database initializer is called. No unrelated interrupted daily/learning/conversation recovery runs. The startup adapter checks an existing file and verified activation receipt, opens it read-only for startup validation, and never creates a missing database or repairs missing schema. A missing feature requires a separately approved activation.

The existing offline isolation runtime is installed BEFORE importing application/config modules. It suppresses dotenv, clears provider configuration, pins SQLite access to the explicit file (and backup only during the approved backup/activation stages), denies credentials/journals/unrelated databases, blocks external networking and provider/ingestion functions. No startup catch-up thread is started and BUILD project-open routes remain denied. Windows binding is exclusive, loopback only; an occupied port is rejected before storage is opened.

No scripted provider is installed in this private mode. Generation is unavailable, not replaced by source excerpts. Existing drafts/provenance can be read, edited, revision-checked, duplicated, copied and exported using established routes. Existing source selection and consent controls remain separate from local reading permission and external-transmission permission.

## Storage contract and exact additive scope

Global user_version remains 9. Runtime writes are allowed ONLY to the 17 existing POSTS-owned tables plus these seven reading tables:

- learn_reading_features
- learn_reading_sources
- learn_reading_positions
- learn_reading_authorizations
- learn_reading_activities
- learn_reading_events
- learn_reading_requests

Required feature versions: conversation_writing=1, long_posts=1, newsletter=1 in posts_storage_features; reading=1 in learn_reading_features. Unknown features/versions or mismatched existing owned schema objects are refused. Original native source columns, v2 markers and required Phase 4B tables are checked. Integrity, foreign keys, file identity and absence of in-flight thinking/finalizing conversations must pass. No forced recovery is attempted.

Activation reuses the already-existing additive POSTS feature definitions and reading migration. If Long Post/Newsletter tables are absent from the earlier shared host, their seven existing tables and associated triggers/indexes/markers are explicit plan additions too. They are never hidden inside startup. A currently complete POSTS schema needs only the seven reading tables. The synthetic suite verifies both plans (7 and 14 table additions). There is no ALTER/DROP/rebuild of original tables, legacy API substitution or schema-version bump.

The generated plan enumerates exact added schema objects, original table counts/row hashes/schema hashes, code hashes, authoritative file identity, backup digest and a plan digest. Neither transcript text nor credentials is printed into diagnostics. The manifest/backup still contain private evidence and must stay in protected ignored local storage.

Activation requires the exact reviewed plan digest. It rechecks the backup and current source against the captured snapshot under BEGIN IMMEDIATE; changed code, source, identity, backup, features or schema refuse activation. It permits only approved CREATE statements and owned-table writes, validates all resulting owned objects/features and compares EVERY preexisting record table and schema object. The only permitted preexisting record additions are the explicitly enumerated feature-version markers. Existing drafts, source words, IDs, timestamps, ordering, permissions, revisions, BUILD/checkpoints and original ledgers remain unchanged.

The receipt is written exclusively and fsynced while the transaction is held. Runtime independently verifies the committed schema/features/protected records; a receipt alone cannot enable an incomplete or rolled-back migration. Serving never re-runs activation. Legitimate subsequent POSTS/reading updates remain compatible with restart; changed protected native/BUILD records or code require a coordinated reviewed handoff rather than silently refreshing the baseline.

## Focused verification

Command:
python -B tools/rehearsal_tests.py test_private_handoff

Final result: 20 Python tests passed. No JavaScript/UI behavior changed; no unrelated accepted suite or founder browser test was repeated.

Coverage:
- Consistent SQLite online backup; original database unchanged; exact added-object plan; no overwrite/new source.
- Populated v9 native sources and drafts, daily drafts at saved revision 2, revoked POSTS consent at revision 2, BUILD authorization revisions 7/11 and checkpoint revision 11/offset 321 preserved.
- Seven reading table activation; existing missing Long/Newsletter feature additions explicitly planned and checked.
- Unknown feature/schema/version, invalid FK integrity, busy sources, changed source/code/backup, replaced files and wrong approval digests refused.
- Forced post-DDL failure and receipt-write failure roll back all source changes; missing schema is never auto-repaired.
- Runtime SQL denies source, BUILD/checkpoint writes, DDL, ATTACH, FK disabling and feature-version changes.
- Actual existing reading routes support explicit local permission, note/question save and reopen, stale revisions, revocation, recommendation attribution and origin checks.
- Existing draft URLs/text and original conversation permissions remain intact. Native/legacy Brain Dump mutations and BUILD actions remain denied.
- Providers, credentials, external DNS and startup/project ingestion are blocked.
- Actual CLI backup and activation on synthetic storage, followed by a short-lived application process against that SAME file. GET/startup/config/export left the complete database fingerprint unchanged. Process stopped by the test; no persistent preview was created.
- Restart after legitimate saved writing/reading changes; protected source changes and replaced identities refuse startup.

An initial run found a fixture method-name error (update instead of the established save API); it was corrected before passing runs. Only final successful results are counted.

The genuine authoritative database, previous backups, private journals, credentials, founder conversations and the two paused worktrees were not opened, copied, edited or migrated. No provider call, live ingestion, commit, merge or deployment occurred.

## Approval-required real-data procedure — NOT EXECUTED

Stage 1 requires fresh founder approval to inspect only the exact authoritative database/process identity, quiesce only its identified writer if needed, perform read-only preflight and make a consistent backup. Do not rely on the old October 25 backup or stale PID. Do not select real source words or run generation.

After approval, from this existing integrated worktree, use explicit absolute paths and new backup/manifest names in a private ignored directory that already exists:

python -B tools/private_acc.py backup --db "<APPROVED_EXISTING_AUTHORITATIVE_SQLITE>" --backup "<NEW_PRIVATE_BACKUP_SQLITE>" --manifest "<NEW_PRIVATE_PLAN_JSON>" --approve-backup

This source connection is read-only and SQLite's online backup captures a consistent snapshot. Verification records original counts/hashes, v9, feature versions, integrity and FKs. Output is the plan digest, not private text. Unsupported or stale contracts stop without source changes. A failed backup is not a valid recovery artifact and is never automatically overwritten.

Stage 2 requires founder approval of the ACTUAL generated manifest, exact object additions and plan digest. Only then:

python -B tools/private_acc.py activate --manifest "<APPROVED_PRIVATE_PLAN_JSON>" --receipt "<NEW_ACTIVATION_RECEIPT_JSON>" --approve-plan "<EXACT_REVIEWED_PLAN_SHA256>"

No server or provider starts in this stage. Verify the activation receipt and preservation results before use. Any source change since backup requires a fresh consistent backup/plan and approval.

Stage 3 requires approval to serve this bounded private mode. The startup command, after successful activation, is:

python -B tools/private_acc.py serve --receipt "<APPROVED_ACTIVATION_RECEIPT_JSON>" --port 8012 --approve-private-use

Expected address ONLY after successful startup: http://127.0.0.1:8012/#learn
Writing workspace: http://127.0.0.1:8012/#posts

No actual URL is claimed live now. An occupied port stops before any database open. The CLI intentionally offers no automatic database creation, migration-on-serve, restoration, scheduling or provider enablement.

## Rollback / failure procedure

Before commit: any schema, preservation, FK or receipt-write failure rolls back the entire activation transaction. Keep the source, backup and diagnostic manifest intact; do not force a migration. A receipt from a failed commit is not trusted by startup.

After commit: if startup refuses or a later defect appears, stop only the identified private host and preserve BOTH the current file and verified preactivation backup. Do not drop reading tables, run the ordinary initializer, overwrite the authoritative file or automatically restore the old backup. Any restore requires separate founder approval, integrity verification and reconciliation of postactivation writing/reading changes to avoid data loss. No automatic restore is implemented.

## Native Brain Dump V2 / full product dependency

The selected saved native conversations remain authoritative and their source identity is preserved for POSTS. The integrated tree still lacks the native V2 continuation/reply/recall/discovery runtime and native screen; legacy /api/conversations routes are explicitly not enabled as replacements. The paused workstream's newer source-side LEARN/BUILD handoff contract is documented there as tests/BRAIN_DUMP_HANDOFFS.md (per the current Notion checklist), but its producer ledgers/destination-consumer semantics are not implemented here. No paused code or private data was imported or modified.

Thus, AFTER separately approved successful activation, this mode is usable for saved writing and durable LEARN reading. New AI generation remains disabled. Complete native Brain Dump + BUILD daily use remains BLOCKED on a separately coordinated native runtime/source-contract integration. Activation alone does not make the full ACC product complete, production-ready or launched. Separate preview databases/drafts are preserved in their original files and are not silently combined into the selected authoritative database.

Requested next action: approve ONLY Stage 1 (exact-file/process preflight and verified consistent backup/plan generation). No genuine-data operation has occurred, and migration/startup still require review of the resulting plan and separate explicit approval.
