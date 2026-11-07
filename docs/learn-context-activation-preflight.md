# Contextual LEARN activation preflight — October 28, 2026

> October 28 activation update: the separately approved five-table native-later activation, narrow write scope and guarded offline restart are complete. See [activation result](learn-context-activation-result.md). Earlier pending-activation statements below are historical. Research and cross-owner BUILD remain disabled.

Status: ACTIVATION-READY for the bounded local/native source workflow, pending explicit founder approval. This task performed only the necessary read-only preflight and prepared this plan. No new tests, backup copy, schema activation, receipt/scope change or restart was performed.

## Verified target and provenance

Database: C:\Users\Vaibhav\Documents\ACC-Private\stores\native-later\acc.sqlite3

Owner: native-later, role native. Device/file identity: 14873346420659563417 / 36310271996480462.

Current source SHA-256: db6e16ec8e5330da9328a37f0093a1a65aaef9e8db68c350b77a9706f9a03634

The approved, hash-verified persistent-handoff metadata traces this exact file identity to the founder-approved persistent working copy of the retained later native V2 evaluation-origin store. Historical origin (not opened): C:\Users\Vaibhav\Documents\Codex\2026-09-04\acc-brain-dump-v2\.test-tmp\brain-dump-ai-evaluation\31312cd534d046b8bdfaeb0d3247df51\evaluation.sqlite3.

This is not the authoritative full ACC history. The four-owner primary history owner remains history at its original read-only ACC location; native-early and founder-writing remain distinct. No contents were imported from any of them. Provenance was established from approved handoff/receipt integrity and file identity, not inferred from schema/table counts. Individual record authenticity was not reassessed by reading private conversation contents.

Current approved manifest: 9bf6b0745bdbff3e5079e9808be15c43cdda341728b3dea3fdaca2ff8b7f0f78. The source schema matches its approved native-later receipt. Current scopes are native_write and writing_write only.

## Non-mutating preflight evidence

Global schema v9; full integrity ok; zero foreign-key errors; 48 existing tables. There are two saved conversations/four messages. No contextual LEARN table or conflicting new schema object exists. Existing conversation/project parent tables and the three POSTS feature markers are present.

Reviewed contextual LEARN implementation hashes match the prior completion manifest. The whole application code delta from the active receipts is exactly the recorded code-only LEARN change set. Previously accepted tests were not repeated.

SQLite access used mode=ro, immutable=1 and query_only, with existing writer-excluding file/sidecar pins. WAL/journal were empty before this access. Source/sidecar identities, sizes, modification times and full file hashes matched before and after. No conversation, note or draft body was queried. Existing owner receipt and backup hashes were verified; other owners' databases were not opened.

## Exact proposed activation

Add only these five tables and their seven immutable-history/provenance triggers and declared PK/unique/FK constraints (12 CREATE objects):

- learn_context_features
- learn_context_activities
- learn_context_permissions
- learn_context_events
- learn_context_runs

Insert only the contextual=1 feature marker. Global version remains 9; table count becomes 53. Do not create sample activities, source consents, research results or source copies. Preserve every old record, table definition, checkpoint, ID, timestamp, revision, consent and history. No reading tables, general migration, Codex catch-up or recovery writes are part of this change.

Add only learn_context_write to native-later. Runtime writes under that scope cover activities, permissions, events and runs; the feature table, destructive DDL/deletes, other owners and unrelated tables remain denied. Per-activity source consent remains separately explicit. External research/transmission and genuine cross-owner BUILD access stay disabled.

Repin the reviewed common code in the four required owner receipts. Only native-later's schema hash, fresh-backup reference and new scope change; the other three receipts receive code-pin refresh only, with their paths, roles, schema and permissions unchanged. Use one guarded localhost-only offline restart after all checks pass, without AI flags or fixture injection. Do not run legacy run.py or the broader private_storage.activate path.

## Backup and rollback protection

Verified existing backup: C:\Users\Vaibhav\Documents\ACC-Private\backups\native-later-formats-20261028T024106Z-7d785ed6\before-formats.sqlite3

Existing backup SHA-256: 1b4b7022ae62a5e316039c8fb65201d6e991109c8e123c22f189df4a3372a024

That backup is valid but predates the Long Post/Newsletter addition. It is not a sufficient pre-LEARN rollback snapshot. After approval, first create a fresh consistent SQLite backup of the current 48-table source in a new private durable directory under C:/Users/Vaibhav/Documents/ACC-Private/backups, preserving every prior backup. Verify completeness, integrity, FKs, source identity and unchanged originals before activation.

Reuse the established exact-target transaction, source pins and receipt procedure. Restrict DDL/DML to the frozen LEARN contract and marker; compare original metadata/schema and source/consent/revision evidence before commit. Any pre-commit failure rolls back atomically. After a committed activation/startup failure, preserve the migrated file and backups, stop safely and report; do not automatically overwrite records or restore a snapshot after new writes. Any restoration requires separate approval and preservation of post-activation data.

Revalidate source, code, process and approved plan immediately before applying it. Drift, pending WAL, a busy writer, changed permissions or a partial installation causes a stop; this plan is not permission to improvise repairs.

## Approval boundary and current runtime

Proposed plan SHA-256: 05f525a8cbb6d2ac90c86ba0542b544908965329901913365b9bde4a51b6f5de

Machine-readable proposed plan: .test-tmp/contextual-learn/activation-preflight.json. It is marked prepared-not-approved-not-applied, not an active receipt or backup.

The current app remains PID 11652 at http://127.0.0.1:8012/#posts, with its existing approved offline manifest. It was not stopped or restarted. No original/paused worktree was modified and no commit, merge, provider/key access, ingestion or deployment occurred. Only this report and proposed metadata artifact were written in the integrated worktree.

No concrete compatibility blocker was found within this bounded operation. Approval is still required for the fresh backup, five-table addition, native-later-only learn_context_write scope, necessary receipt repinning and one guarded offline restart. After approved activation, use a real founder-entered question or explicitly selected native conversation in the existing application; no fictional exercise is proposed. Research discovery, cross-owner BUILD and destination consumers remain outside this activation.
