# LEARN: durable reading, notes and exact resumption — October 27, 2026

Status: implemented and offline-tested in the existing integrated ACC application. Not founder-accepted, live-integrated with the shared Brain Dump database, or a complete LEARN product.

Worktree: C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0
Branch: codex/acc-posts-phase4b-integration
Existing HEAD: f066bbc8961a936ebc728a3068374937ad1fe1b8. Earlier uncommitted POSTS/Long Post/Newsletter/Phase 4B work remains preserved.

## Inspection and product alignment

The current Notion [Product Architecture](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300) and [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6) were read. They specify durable learning history and exact last-read resumption, plus the wider two-part LEARN direction: knowledge-gap resources and grounded real-world/economic applications. This implementation covers the first useful reading-history slice only. No checklist item was marked accepted.

Existing LEARN stores cited recommendations in learn_runs/learn_recommendations and can link a recommendation to a discussion through conversation_learn_items. It had no reading-position ledger, user reading notes or explicit completion semantics. Existing recommendation, retry, refresh and discussion routes are retained.

## Exact user workflow

1. Open LEARN. The reading summary offers Start or continue reading, alongside existing cited recommendations.
2. Either click Start reading on a saved recommendation (retaining its actual recommendation ID, source title, URL, publisher and citation snapshot), or identify an authorized book/document using its title, edition/version and precise reference.
3. Optionally supply an ordered list of exact chapter/verse/section labels from that source. Explicitly state whether the list covers the entire source in reading order. No table of contents, verses or passage text are fetched or invented.
4. Explicitly authorize local source/reading-record storage. This is separate from external AI transmission, POSTS use, Brain Dump memory and connected-source permissions.
5. Save the activity, then open its saved link. Opening the activity, source or a displayed passage is read-only and never records completion.
6. Select a retained source position, or for an unstructured/partial source record the exact locator yourself. Separately confirm actual reading and/or actual discussion, then save.
7. Save source-linked notes, questions or reflections in your own words. A record can concern the selected position or the source as a whole. Saving a note or question never marks anything read.
8. Return through LEARN or the stable #learn/reading/<activity-id> URL. See the last explicitly confirmed reading position, exact saved notes, unresolved questions and the next unread position when the retained source catalog supports it.
9. To correct progress, choose the current record being corrected, select its replacement position/flags and give your reason. The prior record remains in history. Questions can be explicitly marked answered or reopened; ACC does not invent answers.

Starting/saving an activity returns an explicit Open saved reading activity link rather than automatically navigating away from a mutable form. Saved notes are append-only in this slice; corrections/reflections can be recorded as further source-linked notes rather than silently rewriting the old words.

## Resumption and correction semantics

Progress consists of explicit facts for individual positions. Confirming chapter 3 does not silently mark chapters 1 and 2 read. Reading and discussion are separate user-confirmed claims; no AI discussion or verified understanding is asserted.

The last confirmed reading position is the most recently confirmed still-valid reading fact, not the numerically highest chapter/verse. New corrections use monotonic activity revisions, retain the old event/reference/reason and override its effective state. Stale tabs and attempts to correct already-superseded records are rejected.

For a supplied complete ordered catalog, the next unread position is the first not-confirmed-read item in that actual list, preserving earlier gaps. No arithmetic is applied to labels. Once every supplied item is explicitly confirmed read, the app states only that this supplied catalog has no unread positions.

For partial or absent catalogs, exact next unread is UNKNOWN. A separate next known listed position can be shown without claiming that missing chapters/verses do not exist. Catalog completeness/order is explicitly user-supplied, not independently verified book metadata. Source identity and supplied catalog are immutable; a different edition/catalog needs a distinct source reference rather than an overwrite.

The retained source, optional provided passage excerpts and their hashes, actual location labels, note text, event timestamps, revisions, question-status changes and correction chain remain attributable. Read history is not a generated summary or an inferred belief.

## Storage and permission boundary

Seven additive local tables:
- learn_reading_features
- learn_reading_sources
- learn_reading_positions
- learn_reading_authorizations
- learn_reading_activities
- learn_reading_events
- learn_reading_requests

Feature version is reading = 1; schema v9 remains unchanged. The migration has one rollback savepoint, rejects unknown future feature versions, and does not rebuild existing tables. Foreign keys and scope checks prevent cross-source/activity references. Original source identity, positions, authorization history, events and request receipts are append-only.

Saves use an immediate SQLite transaction, expected activity revision, expected local-source authorization revision, and idempotent request identity. Concurrent retries cannot duplicate progress; a stale tab cannot overwrite newer notes/progress. A failed transaction leaves no partial source, position, event or revision.

Revocation retains existing user-owned history read-only and blocks new records until explicitly renewed. Old permission revisions remain invalid after renewal. No new source/notes are placed in AI prompts, general memory, BUILD or POSTS automatically. Browser retry keys use an opaque SHA-256 digest, not the private note text.

Only the normal application's own local Database initializer enables this feature. SharedWritingDatabase and its write allowlist were NOT changed. ReadingStore explicitly refuses the protected shared-database host before performing reading I/O. The shared-host test verifies no schema/record changes on refusal.

## Focused verification

Commands:
python -B tools/rehearsal_tests.py test_reading
node --test tests/test_reading.js tests/test_learn_refresh.js

Results: 25 Python tests and 17 JavaScript checks passed.

Python coverage includes:
- Source creation/authorization, saved recommendation attribution, exact retained excerpts, absent/partial catalogs and unknown successors.
- No completion from GET/opening, notes, questions or discussion alone.
- Read/discussed facts, source gaps and newer lower-position corrections superseding older higher claims without deleting history.
- Explicit question resolution/reopening, source revocation and renewal, stale activity/authorization revisions, concurrent retries and competing tabs.
- Idempotency, strict input/origin validation, cross-source rejection, immutable evidence, rollback of failed events/source creation, v9 integrity and export.
- Populated v9 migration preserving existing POSTS drafts, LEARN recommendations, Brain Dump source records, BUILD records/checkpoints and consent revisions, with all prior schema objects unchanged.
- Explicit refusal to attach reading storage to the protected shared-database host without a coordinated integration.
- No automatic inclusion of private reading notes in LEARN/BUILD/memory context.

Durability evidence:
- A synthetic authorized source was saved through the actual integrated HTTP routes.
- An older high reading position was confirmed, then explicitly corrected to an earlier actual position.
- An exact unresolved question was saved.
- Only the test-owned application subprocess was stopped and restarted against the SAME disposable SQLite database.
- Reopening returned the entire identical saved activity, the newer corrected position, exact next unread catalog item, original source and exact unresolved question text.
- No database reset/replacement or fabricated continuity was used.

JavaScript coverage includes actual app routing, explicit local consent, recommendation-source registration without retyping/overriding citations, no mutation on passage display, separate confirmations, correction payloads, exact note text, unknown next positions, escaped source/user text and safe link schemes, revoked permissions, stale/failed reloads retaining unsaved text, pending-operation locks, double-click protection and stable retry identities. The existing single LEARN refresh scroll test also passes.

Execution logs are in ignored .test-tmp/learn-reading-python-results.txt and learn-reading-js-results.txt. No unrelated accepted POSTS/Newsletter suites or founder browser checks were repeated. Test processes were temporary integrated servers with disposable data, provider/network guards and disabled startup/project-open ingestion; no separate demonstration app or persistent preview was created.

## Files changed in this milestone

New:
- src/reading.py — local reading persistence, permissions, projections, correction ledger and migration.
- src/static/learn-reading.js — integrated reading screens, source registration, safe confirmations, notes/questions and retry/navigation guards.
- tests/test_reading.py — focused storage, migration, HTTP and application-process restart checks.
- tests/test_reading.js — controller/rendering/actual-router checks.
- docs/learn-reading-verification.md — this report.

Updated:
- src/db.py — local feature initialization and reading export.
- src/server.py — strictly validated local reading routes and static asset.
- src/static/app.js — LEARN summary, recommendation reading links, routing and unsaved/pending guards.
- src/static/index.html — reading module inclusion.
- src/static/styles.css — scoped reading panels and safe text wrapping.
- README.md — workflow, evidence and boundaries.

No Short/Long/Newsletter generation service was rebuilt. The shared Brain Dump database, other worktrees, existing previews, private records and credentials were not accessed or changed. No provider call, ingestion, commit, merge, deployment or product launch occurred.

## Limits and single next milestone

This is offline-tested local implementation, not real founder acceptance. There is no automatic PDF/book parsing, verified canonical chapter catalog, source fetching, reading comprehension assessment, semantic discussion capture or automatic long-term AI recall. Notes are user-authored, and reading/discussion flags are user-confirmed.

The genuine shared Brain Dump host remains an explicit dependency boundary: making reading history available there requires a coordinated, authorized storage/permission integration. No shared schema change or private Brain Dump/BUILD import was attempted. Current reading records belong to this application's own local database.

Single next milestone: a consent-bounded knowledge-gap and attributable-resource handoff from one explicitly authorized Brain Dump or current BUILD direction into LEARN, after coordinating that source contract. Grounded real-world applications and economic opportunity discovery remain subsequent connected LEARN capabilities; they are not implemented by this reading ledger. No writing-quality evaluation is requested.
