# Shared Brain Dump V2 → POSTS evaluation handoff

October 25, 2026. **PASS for the approved offline shared-database handoff.**
The founder's earlier offline-workflow acceptance is retained; no repeated manual
acceptance is requested. This is not a production migration or real-AI quality pass.

## Authoritative storage and backup

The original marked Brain Dump real-AI evaluation database remains authoritative.
It was not copied into the separate POSTS preview, replaced, reset, converted into
daily sessions or populated with synthetic sources.

Before implementation/migration, SQLite's online backup API made a consistent
backup at:
`.test-tmp/shared-brain-dump-handoff-20261025T043805Z/before-posts.sqlite3`.

Backup SHA-256:
`a19a7e1cfa78aa0a0221550abf9e608b27119f23461cf590ced236747ef9f07f`.

The adjacent ignored `backup-manifest.json` records the exact authoritative path,
file identity, original table/row hashes and consistency checks. Backup schema,
records and integrity matched the source inside a consistent read transaction.
No transcript text or credentials are recorded in the report/operational evidence.

Before handoff: **schema 9, 1 conversation, 6 messages, integrity ok,
zero foreign-key violations**. The genuine conversation's exact saved IDs, user and
assistant messages, timestamps, sequence and other existing records are preserved.

The migration was rehearsed on a backup-derived database before touching the
authoritative database. All **31 original tables and 60 original schema objects**
remained identical. A forced migration failure on synthetic data rolls back all
new tables; invalid versions or busy conversations are refused without recovery.

## Exact implementation changes

All source/test/documentation changes are in the existing integration worktree,
branch `codex/acc-posts-phase4b-integration`, baseline
`f066bbc8961a936ebc728a3068374937ad1fe1b8`. No commit.

- **New `src/shared_writing.py`**: opens an existing schema-9 V2 database in
  mode=rw (never creates a new database). Adds only the existing POSTS schemas,
  indexes/triggers and feature marker in one atomic transaction. It deliberately
  does not run the general Database initializer, which also performs unrelated
  interrupted-state recovery and legacy processing.
- Ten additive tables: `writing_drafts`, `writing_generation_batches`,
  `writing_generation_items`, `posts_conversation_authorizations`,
  `posts_voice_preferences`, `posts_storage_features`,
  `conversation_writing_batches`, `conversation_writing_drafts`,
  `conversation_writing_items`, `conversation_writing_selections`.
  No original table is altered/rebuilt and no original record is updated.
  Global schema version remains **9**.
- Existing conversation/message foreign keys now resolve directly in that same
  authoritative database. Exact message spans, IDs, timestamp/input method,
  ordering, immutable source snapshots and generation/duplicate provenance retain
  the existing native writing contract. No proxy conversation/daily session or
  cross-database transcript import is used.
- A SQLite authorizer permits writes only to POSTS-owned tables. It rejects source,
  memory, discovery/review, BUILD/checkpoint writes, ATTACH, destructive DDL and
  disabling foreign keys. The database identity is pinned for subsequent opens.
- **New `tools/shared_writing_runtime.py`**: distinct from the existing synthetic
  rehearsal runtime; permits only the one explicit authoritative database,
  suppresses dotenv/credential configuration, denies journals/unrelated databases,
  permits loopback networking only, and blocks real AI/connected ingestion entry
  points. Existing rehearsal guards were not weakened.
- **New `tools/serve_shared_writing.py`**: requires the verified backup manifest,
  validates the source marker/file identity and original-record hashes, binds the
  port before migration, then serves the existing Your Writing Voice UI, source
  selection, preference controls, generation and durable editor.
  It exposes only bounded POSTS routes; source-message changes, conversation
  replies, daily generation and connected BUILD routes are unavailable.
- The evaluation provider is the existing deterministic offline provider. Every
  output is marked **scripted / not AI writing**; external permission remains
  false. No alternate real-provider switch is provided.
- Export is explicitly labeled `posts-writing-only`, including draft and batch
  provenance/preferences. It does not claim to be a full V2 transcript/discovery
  export. The original V2 ledgers remain intact in the authoritative database.
- **New `tests/test_shared_writing.py`**, this report, and README/report notices
  document the bounded host and evidence.

The accepted editor/controller, daily processing, BUILD implementation and separate
Brain Dump V2 code were not changed or wholesale merged. Existing integration
working changes remain intact. Only the explicitly approved evaluation database in
the Brain Dump worktree gained POSTS tables.

## Process handoff and actual original-record checks

Before stopping it, PID **29904** was verified as the exact
`evaluate_brain_dump_ai.py` process for the approved session and the 127.0.0.1:8012
listener. Only that live-enabled process was stopped. No provider call was made.

The integration worktree now serves **<http://127.0.0.1:8012/#posts>** using the
same authoritative database and an offline-only runtime. The new host was restarted
once to load its final tested version, again preserving the same database.
The launcher verifies the backup and original records on every restart.

Resume command, from this integration worktree only, while the port is free:

```powershell
python -B tools/serve_shared_writing.py --backup-manifest .test-tmp/shared-brain-dump-handoff-20261025T043805Z/backup-manifest.json --port 8012
```

Automated HTTP checks against the real running host confirmed:

- The catalog IDs match the actual saved V2 thread IDs.
- The source is classified V2; writing permission starts at revision 0/off.
  No user text is returned before permission, and no permission is inferred from
  memory/retention or the fact that a conversation was saved.
- Generation availability is explicitly mock; no batches or drafts are created by
  opening/restarting the app. No real-source permission was granted by the agent.
- Config reports offline; product/source/editor assets are available.
- Unrelated source/BUILD/sample routes are denied.
- Original records and schema objects compare exactly to the verified backup;
  integrity remains ok and foreign-key checks return no violations.

This uses genuine saved records, not synthetic copies in the POSTS database.
The genuine record check is metadata/integrity only: it does not silently select
personal source text or run scripted writing over it.

## Focused automated tests

**13 Python tests passed**:

```powershell
python -B tools/rehearsal_tests.py test_shared_writing
```

These use temporary synthetic databases, not real founder content. They cover:

1. Additive initialization, all original/source/discovery/base records preserved,
   repeat initialization and no dummy daily sessions.
2. Atomic rollback of all new POSTS tables on migration failure.
3. Refusal of wrong schema version or in-flight source without state recovery.
4. SQL denial of source/BUILD/ledger modifications, ATTACH and FK disabling.
5. Metadata-only catalog, separate content permission, user-only evidence and
   refusal of external transmission in offline generation.
6. Actual HTTP generation, idempotent retry, exact edit/save, stale revision
   rejection, duplicate lineage, writing export and restart.
7. Revocation during a delayed provider response commits no drafts.
8. Host/origin restrictions and no implicit memory/BUILD bootstrap retrieval.
9. Backup/file-identity verification and restart validation.
10. Runtime denial of credentials, journals, other databases, external DNS and
    provider functions.
11. Explicit preference review/correction/reset and persistence without generation.
12. Honest insufficient material; invalid/assistant source selection never
    reaches the mocked provider.
13. The actual launcher in a Python subprocess: saved exact draft and batch persist
    through termination and a second process against the same fixture/database,
    with no automatic extra batch.

**10 JavaScript tests passed**:

```powershell
node --test tests/test_native_writing.js
node --test --test-name-pattern="actual router" tests/test_posts.js
```

Six native UI tests preserve selected-span/Unicode handling, exact review/consent,
double-click/lost-response retry identity, navigation protection, honest mock
status and native duplicate provenance. Four actual-router tests preserve delayed
Duplicate navigation, late-input protection, navigation failures and retries.

An initial Python run encountered Windows fixture cleanup errors from SQLite
connections left open; explicit connection closure corrected those tests and backup
verification. The new process-restart test initially compared a batch's pre-edit
text with its post-edit view; the expectation was corrected to the saved revision.
Neither failed run is counted as passing evidence. The final 13-test run passed.
Unrelated/full accepted suites were not repeated.

## Preservation and scope limits

The separate founder POSTS database still has **10 drafts**; the separate native
synthetic POSTS database has **12 drafts**. Entire logical database fingerprints
match their pre-handoff snapshots, including text, revisions, permissions and
provenance. Their existing preview processes/ports **64779, 52267 and 62686** were
not stopped or repointed. Neither separate database was reset or migrated.

No BUILD source, original checkout, original POSTS checkout or separate V2 source
was edited. No external call, credential read, ingestion, commit, merge, push or
deployment occurred. Backup/rehearsal/runtime artifacts stay ignored.

Implemented: real saved conversation → explicit writing permission → exact user
spans → review/optional corrected preferences → separate offline generation consent
→ scripted batch → existing durable editing/provenance workflow.

Still simulated: post composition by AI, meaningful semantic distinctness and
authentic writing quality. The real provider request assembly exists, but all real
provider calls are disabled in this host. Scripted excerpts are not represented as
genuine authored AI posts.

This bounded host reads saved V2 sources and permits POSTS writes; it does **not**
replace the native V2 conversational AI engine or discovery-review UI. Those records
are retained; conversation continuation/replies are deliberately disabled during
this offline handoff. Full combined application navigation and any later live
conversation/provider capability remain separate development scope.

The next milestone is a bounded real-AI Short Posts acceptance path: per-request
source/guidance approval, provider/model/usage evidence and an enforced call/token
budget before any separately authorized paid call. Then finish topic-selected
Long Post generation and Newsletter's three-day cycle **and** at least three
eligible authorized Brain Dumps. Neither remaining format is cancelled.
