# Native Brain Dump → durable POSTS storage: verification

> October 25 update: the approved [evaluation-only shared-database handoff](posts-shared-brain-dump-handoff.md)
> now exposes original saved V2 records without source copies. The separate-database
> integration blocker below describes the October 24 state. Real-AI quality remains untested.

October 24, 2026. **PASS for bounded local offline integration.**
This is implementation and synthetic acceptance evidence, not founder acceptance,
real-AI writing-quality approval, a merge of the separate Brain Dump V2 application,
or a production launch.

Worktree: `C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0`.
Branch: `codex/acc-posts-phase4b-integration`.
Committed baseline: `f066bbc8961a936ebc728a3068374937ad1fe1b8`.
All changes remain uncommitted. Other worktrees were not modified.

## Storage contract

The earlier [boundary report](posts-conversation-native-boundary.md) is historical.
Its daily-session foreign-key blocker is resolved without rewriting the old tables.

- `src/writing_native.py` adds feature marker `posts_storage_features`, version 1
  for `conversation_writing`, plus `conversation_writing_batches`,
  `conversation_writing_drafts`, `conversation_writing_items` and
  `conversation_writing_selections`.
- Native records explicitly use source type `brain_dump_conversation` and foreign
  keys to the actual saved conversation and original selected user messages in
  this application's database. They retain exact quotes, Unicode code-point
  offsets, full-message hashes, sequence, timestamp and input method.
- These are POSTS-owned backing tables behind the existing writing facade,
  editor, history and export. They are not a second application or history
  database. No synthetic daily session or daily candidate is created.
- Existing daily tables, NOT NULL session foreign keys, table definitions, draft
  identities, URLs, revisions, timestamps and records remain intact. The native
  API shape has null daily session/candidate fields rather than fake identifiers.
- Parent/lineage, selected-message role/offset/quote and immutable-provenance
  triggers supplement foreign keys. Namespace triggers prevent draft or batch
  IDs colliding across the daily and native stores.
- Migration is CREATE-only under a SAVEPOINT with an additive feature marker.
  It performs no DROP, ALTER, table rebuild or legacy backfill.
  `PRAGMA user_version` remains **9**. A forced migration failure rolls back
  all feature schema/marker changes; safe retry succeeds. No destructive
  downgrade procedure was introduced or required.

This deliberately uses additive backing tables instead of the earlier proposed
nullable-FK rewrite. No shared Brain Dump schema change or other-worktree change
is required for sources already stored in this application.

## Permission, generation and persistence boundaries

The existing generation endpoint accepts a strictly validated conversation source:
conversation ID, content-authorization revision, selected message spans/hashes,
optional explicitly approved preference revision, request guidance, reviewed
context hash, request ID and separate external-consent boolean.

The local prepare-writing endpoint resolves only selected user-message spans,
derives temporary language observations from those spans and assembles any opted-in
reviewed preferences. It returns the exact source/guidance context for review.
It does not contact a provider. UI changes clear that review and its consent.

Content permission never follows from BUILD, remembering, connected sources or
style approval. Content/message changes require renewed permission. Preferences
remain explicitly reviewed, editable and resettable; edits/publication statuses
are not silently learned. No unselected history, assistant suggestions, BUILD
material, memory or connected context is added.

Source, context and permission/preference revisions are checked at preparation,
inside request reservation, immediately before dispatch and inside output commit.
Revocation or a style reset during a delayed provider response produces no drafts.
Offline consent records `authorized_external=0`; real-provider mode separately
requires explicit external permission. This preview disables that provider path.

The native path uses the existing provider request builder, output validator,
3–5-post contract and weighted X character limits. Each post's grounding quote
must occur inside an actual selected message, not across concatenated messages.
All drafts/items complete atomically; invalid or failed output creates no partial
batch of drafts. No offline excerpt is silently promoted to AI writing.

A durable pending reservation, context-bound request ID and browser retry identity
prevent double-click/retry generation. Lost-response retries retrieve the same
pending/completed batch; refresh/restart do not automatically generate or retry.
Provider calls do not hold a database write transaction.

The accepted POSTS editor/controller still owns exact-text save, revision fencing,
reopen, duplicate and copy. Native records use the same routes. Duplicates preserve
original conversation/message evidence and batch/provider/rationale rather than
attributing their text to an inferred parent-session mode. History/export include
both source types. The bundled daily processor's three-candidate contract is unchanged.

## Automated evidence: 24 Python and 38 JavaScript tests passed

All provider transports were mocked or denied, databases disposable, and real
journals/connected ingestion disabled. Only affected suites/cases were run.

Python, through `python -B tools/rehearsal_tests.py`:

| Selection | Passed | Evidence |
| --- | ---: | --- |
| `test_native_writing` | 12 | Populated-v9 preservation and migration failure rollback; native create/edit/reopen/duplicate/export/restart; exact message attribution; real request assembly with mocked transport; selected-only guidance and preference opt-in; stale permissions/profile reset; concurrency and pending restart; strict validation/X limits/atomic failure; SQL provenance/namespace constraints; existing HTTP routes. |
| `test_writing_conversations` | 9 | Content/style/BUILD isolation, user-only evidence, revision renewal, profile correction/reset/restart, no dummy daily session or automatic learning, legacy compatibility. |
| `test_writing_generation.ShortPostTests.test_permission_source_and_context_boundaries` | 1 | Existing daily selection/consent boundaries. |
| `test_writing_generation.ShortPostTests.test_concurrent_retries_have_one_provider_call_and_one_batch` | 1 | Existing daily retry protection. |
| `test_writing_generation.ShortPostTests.test_exact_edit_duplicate_export_and_restart_preserve_lineage` | 1 | Existing daily durable editor/lineage compatibility. |

The first eleven native tests passed together; the subsequently added namespace
collision case passed separately. Counts above are distinct tests, not rerun totals.

JavaScript, through `node --test`:

| Selection | Passed | Evidence |
| --- | ---: | --- |
| `tests/test_native_writing.js` | 6 | No onload generation/preparation; Unicode/CRLF/initial-newline offsets; explicit spans/preferences; review/consent invalidation; delayed double-click; offline external=false; lost-response/remount retry ID; navigation lock/storage failure; native editor/duplicate provenance. |
| `tests/test_conversation_posts.js` | 7 | Source/permission/profile UI, pending and dirty-state protection, native source routing. |
| `tests/test_writing_workspace.js` | 6 | Existing three-format workspace/history boundaries. |
| `tests/test_short_posts.js` | 15 | Affected existing generator/results behavior. |
| `--test-name-pattern="actual router" tests/test_posts.js` | 4 | Actual controller/router delayed Duplicate navigation, navigation failure/retry and pending editor protection. |

Changed Python syntax (AST), JavaScript syntax and `git diff --check` passed.
The entire Python suite and unrelated accepted durability tests were not repeated.

## Populated schema-9 / original ten-draft preservation

The automated populated fixture includes ten old daily drafts plus BUILD project
authorization revisions 7/11, checkpoint authorization revision 11, byte offset
321, line 7 and segment state. Migration leaves those records unchanged.

Additionally, the previously marked ten-draft disposable preview database was
opened read-only and copied with SQLite backup into a temporary disposable fixture.
The copy was migrated with the new initializer. All ten draft rows and legacy
daily sessions, candidates, batches/items, BUILD/checkpoint rows and legacy table
SQL definitions remained identical. Every old draft could be read; one was edited
only in the copy and reopened exactly after a database-object restart.

The original preview was not reset or replaced. Its original logical SHA-256
remained:
`cd3fcdd8efae0da4a168efb10627908e7081191ed0945a4d21129faa239e5958`.
The temporary compatibility copy was removed after verification.

## Actual product browser and process-restart evidence

Live isolated preview: <http://127.0.0.1:52267/#posts>.

Same retained synthetic preview session:
`4431b02e615448a4a0621c1ce8ce77e3`.

Resume, without resetting or replacing its database:

```powershell
python -B tools/preview_writing_conversations.py --session 4431b02e615448a4a0621c1ce8ce77e3 --port 52267
```

Database:
`.test-tmp/conversation-posts-preview-4431b02e615448a4a0621c1ce8ce77e3/preview.sqlite3`.
The launcher validates its synthetic marker and retained database before resuming.
It binds only 127.0.0.1; denies real providers and external networking; does not
load dotenv/credentials; blocks real journal discovery/reads, startup/project-open
and connected ingestion. Only local writing/permission/profile test mutations
are allowed. Existing previews on ports 64779 and 62686 were left running.

The browser exercised the actual Your Writing Voice source route, not a temporary
test page:

1. Opened `synthetic-saved-brain-dump`, explicitly granted content permission
   (revision 3), selected its three real user messages; assistant text excluded.
2. Entered synthetic optional guidance, reviewed exact selected words/effective
   guidance, then separately consented to the offline check.
3. Generated five durable **scripted, not AI-written** test drafts, with one batch
   and external authorization false.
4. Edited draft `69ca3878-295b-4493-a7e4-d5d625d4c232` and saved revision 2,
   preserving two initial spaces, a line break and an emoji. Reopen and browser
   refresh returned exactly the saved text.
5. Opened original-message provenance (real message ID/sequence/time/input method,
   quote/offsets, authorization revision, provider/rationale and effective guidance).
6. Duplicated through the actual router to
   `0f8d208c-5354-4a63-bc2e-2e3de545251b`, revision 1, exact saved text and
   original lineage/provenance. Copy showed success; nothing was published.
7. Stopped only the identified synthetic preview process and resumed the same
   marked database, with identical isolation settings. Reopened both exact draft
   URLs; revision/text/provenance persisted.
8. History showed six scripted records (five batch outputs plus duplicate) in
   its labeled developer archive. Normal writing history was not populated with
   misleading AI results.

Original edited draft:
<http://127.0.0.1:52267/#posts/draft/69ca3878-295b-4493-a7e4-d5d625d4c232>.

Duplicate:
<http://127.0.0.1:52267/#posts/draft/0f8d208c-5354-4a63-bc2e-2e3de545251b>.

Before/after process-restart fingerprint of conversation messages, authorization,
preferences, native batches/drafts/items/selections:
`227e6846c91ee241bfdcb0075854d2b5e01a1df39f6347d476f54eb8c2a9e9b3`.
Database file identity remained `14873346420659563417:12384898975667590`.
After restart: four original messages, one batch, six drafts, schema 9, no
foreign-key violations, zero daily sessions or connected sources. No founder
history was imported or simulated.

Screenshot: `posts-native-storage-oct24.jpg` in this chat's visualization directory.
These are agent-operated synthetic checks; founder usability/quality acceptance
has not been claimed.

## Affected-file manifest for this storage milestone

Pre-existing uncommitted Phase 1/native-source work is retained. This list describes
this milestone's additions/edits, not every existing uncommitted file.

- `src/writing_native.py` (new): additive migration, real source-span storage and native batch service.
- `src/db.py`: initialize additive feature schema and include native writing in export.
- `src/posts.py`: unified get/list/save/duplicate facade for daily/native drafts.
- `src/writing_generation.py`: native dispatch/get/list/export and source-namespace protection.
- `src/writing_conversations.py`: source readiness and native generation availability.
- `src/server.py`: unified writing history, native preparation/batch routes and asset.
- `src/static/native-writing.js` (new): selected-span review, guidance/consent, idempotent native composer.
- `src/static/conversation-posts.js`: native composer integration and permission/profile guards.
- `src/static/posts.js`: native editor/history source links and provenance.
- `src/static/short-posts.js`: native result source and batch guidance/provenance.
- `src/static/app.js`: unified writing history.
- `src/static/index.html`: native composer script.
- `tools/preview_writing_conversations.py`: deterministic offline provider through existing generator and bounded local mutation allowlist.
- `tests/test_native_writing.py` (new), `tests/test_native_writing.js` (new): focused native regressions.
- `tests/test_writing_conversations.py`: readiness assertion for completed storage path.
- `README.md`, `docs/posts-conversation-native-boundary.md`,
  `docs/posts-native-storage-verification.md`: current behavior and evidence.

No changes to the bundled daily processor, accepted Duplicate/Reopen controller,
other worktrees, external-provider wire implementation or existing old preview
launchers were required. No commit, merge, push, deployment or real ingestion occurred.

## Founder review and remaining integration boundary

Open the preview, select the synthetic saved Brain Dump and choose its exact user
messages. Review selected words/voice guidance; check the separate offline
permission; run the labeled offline check. Open an output from the developer
results/archive, edit/save/reopen, inspect provenance, then duplicate/copy.
Already saved examples above permit immediate durability inspection.

There is no remaining daily-FK blocker for native conversations stored in this
application. The separate Brain Dump V2 application still has its own worktree,
conversation engine/UI and database: coordinated integration and schema review
remain necessary before actual founder records there become available here.
Those records were not accessed, imported or copied. This change does not claim
direct full Brain Dump V2 integration or test its genuine conversational continuity.

The next milestone is controlled authentic Short Posts acceptance after that
source/application handoff is authorized and reviewed: one deliberately selected
authentic source, exact source/guidance review, separate explicit external
permission, bounded real provider/model/usage evidence and founder assessment of
fidelity, distinctness and natural voice. No such call or quality acceptance has
occurred. The offline preview cannot assess prose quality.

Then complete Long Post source-supported topic angles → user selection →
substantial draft; then Newsletter three-day editorial cycle **and** at least
three distinct eligible authorized Brain Dumps → three suggested topics →
one selected substantive issue. Long Posts, Newsletter generation/eligibility and
learned voice/sample calibration remain unimplemented, not cancelled.
