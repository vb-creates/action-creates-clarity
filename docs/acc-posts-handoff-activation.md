# Native Brain Dump → POSTS activation — October 27, 2026

The approved storage activation and exact-source handoff are complete. This is local integration verified with mocked providers; real AI writing remains disabled.

## Storage and safety

Target: C:/Users/Vaibhav/Documents/ACC-Private/stores/native-later/acc.sqlite3.

Fresh verified private backup:
C:/Users/Vaibhav/Documents/ACC-Private/backups/native-later-posts-20261027T135340Z-3b92d426/before-posts.sqlite3

Backup SHA-256: 93111465fd5aae338a8401be8758265ed7b9ae2d15781b651feebe0dbefde9f8.

SQLite backup API, full integrity/FK checks, metadata comparison and non-header byte comparison passed. The durable backup directory is private to the Windows user and SYSTEM. Existing originals and backups were preserved.

Exactly ten reviewed POSTS tables and 25 required schema objects were installed transactionally. Global schema remains v9; table count changed from 31 to 41. All existing table counts, ID/timestamp/revision metadata and schema objects were preserved. The installer authorizer denies existing-table data writes and unrelated DDL. The only inserted row is the conversation_writing version-1 feature marker. No permissions, preferences, batches or drafts were created. Integrity is ok; FK errors are zero. No LEARN, Long Post or Newsletter storage was installed. Installation rollback was tested; genuine-data backup restoration was not performed or authorized.

Only native-later gained writing_write, matching native-early. History remains primary and read-only; founder-writing and all owner paths/roles/content-reading scopes are unchanged. No databases were merged or conversations copied.

New private control directory:
C:/Users/Vaibhav/Documents/ACC-Private/access/posts-handoff-20261027T135340Z-3b92d426

Its ownership-approved.json SHA-256:
1cfad79c13638ecebda570b4830fdddd1c7aafe5af29d50cdd274688281eeca8

After validating backups, receipts and code pins, only previous host PID 8148 was stopped. One guarded offline restart runs PID 21132 at http://127.0.0.1:8012/#posts. Sanitized startup uses tools/private_acc.py serve-owners, no AI policy, no mock injection, no credentials or ingestion. No legacy startup was used.

## Product changes

The native screen links to source review in Your Writing Voice. Actual user-authored messages, IDs, order and timestamps appear before POSTS consent; assistant messages and other owners are excluded. A reviewed-source hash and revision fence the grant. Changed words cause conflict and refreshed review with consent unchecked. After consent, exact message/span selection and permitted guidance reach the existing generator. Reusable preferences remain opt-in, editable and resettable. Revocation/corrections fence stale generation.

The actual guarded generation route uses existing services with server-owned mock injection only in automated fixtures. Normal startup explicitly refuses generation before provider calls or draft writes. Existing editing, revisions, duplicate, reopen and provenance are reused. No scripted outputs were inserted into private stores.

Files changed for this task: src/posts_storage_activation.py; src/native_brain_dump.py; src/writing_conversations.py; src/owner_routes.py; src/static/native-brain-dump.js; src/static/conversation-posts.js; tests/test_posts_handoff.py; tests/test_owner_routing.py; tests/test_conversation_posts.js; this report; historical boundary report resolution note. Earlier uncommitted work remains intact.

## Focused verification

11 Python tests passed: all eight tests in test_posts_handoff; owner routing source-permission/LEARN separation; no implicit thinking recovery on reopen; native runtime bounded request assembly.

18 JavaScript tests passed:
node --test tests/test_conversation_posts.js tests/test_native_writing.js

Coverage includes additive/rollback safety, permission isolation, pre-consent source review, stale review, opt-in guidance, actual owner-route three-candidate mock generation, idempotency, edits/revisions/duplicate/reopen/provenance, revocation/corrections, assistant/cross-owner exclusion, source spans and navigation protection. Accepted broad suites were not repeated.

25 localhost checks passed: four owner capabilities, pinned mapping, offline config, empty new preferences/drafts, blocked BUILD/legacy/unarmed AI/generation/ingestion/LEARN mutations, missing review hash, missing/unknown/stale owner headers, external Origin, wrong-owner requests and product assets. No private source bodies were fetched or app records written. The verification helper initially expected Python False instead of the established SQLite integer 0; only that helper expectation was corrected.

Post-start native-later metadata exactly matches activation; new tables remain empty except the marker. Other three main database files and identities are byte-identical to the pre-restart baseline, with no pending WAL writes. History has no sidecars and its OS write-handle probe was refused. All backup hashes, receipts and code pins were reverified. Other three worktree branches/HEADs/statuses are unchanged. Syntax and diff checks passed. No commits, merges, provider calls, credentials, ingestion or paused-worktree modifications.

Private evidence: backup-manifest.json beside the backup; posts-only-plan.json, activation-result.json, runtime-process.json, post-startup-verification.json and protected-worktrees-verification.json in the control directory. Test logs: .test-tmp/posts-native-handoff-python.txt and .test-tmp/posts-native-handoff-js.txt.

Remaining boundary: genuine Short Posts provider activation requires separate explicit approval. No real-AI quality acceptance is claimed. Long Post/Newsletter/LEARN activation is outside this task. The [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6) completion state was not changed.
