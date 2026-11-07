# Newsletter capability — October 26, 2026

Status: local implementation and focused offline verification complete. Real-AI writing quality is deferred by the founder until daily ACC use. No writing-quality evaluation is requested or initiated.

Verified worktree: C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0
Branch: codex/acc-posts-phase4b-integration
HEAD remains f066bbc8961a936ebc728a3068374937ad1fe1b8. Earlier uncommitted Short Posts, Long Post and Phase 4B work is retained.

## Implemented product flow

Newsletter is now the third usable section in Your Writing Voice, alongside Short Posts and Long Post. Route: #posts/newsletter. It uses saved Brain Dump V2 conversations from the application's existing database, with no manual source-entry worksheet, conversation copies, proxy daily sessions or cross-database import.

Readiness requires BOTH:
- The three-day editorial cycle is due.
- At least three distinct, saved V2 conversations have current POSTS content authorization and saved user-authored words.

Three messages from one conversation count as ONE Brain Dump. Busy conversations, unauthorized/changed sources, ordinary daily conversations and BUILD conversations do not qualify. The screen shows eligible source count and due state, including not-ready states, without generating anything.

The first cycle is anchored to the oldest currently eligible conversation's actual saved created_at timestamp plus 72 hours. After a successful issue draft, the next cycle is due 72 hours after that draft completed. Topics, failed or insufficient attempts, edits, copies and duplicates do not advance the cycle. Scripted and AI cycles are separate, so an offline fixture cannot consume the real AI cycle. These are readiness checks when the app is used, not a scheduler or sending mechanism.

The user inspects original source/permission links, selects 3–10 different eligible Brain Dumps, then explicitly selects whole user messages or exact spans in each. Request content is capped at 24,000 selected characters across sources. Current authorization revisions and full-message hashes bind the selection. Assistant wording is excluded.

Topic suggestions require a locally reviewed request and explicit generation/transmission consent. They return exactly three distinct grounded angles, each with attributed evidence from every selected conversation, or an honest insufficient-material response.

Choosing a saved topic does not draft. The user reviews and separately permits the chosen-topic drafting request. One substantial Newsletter draft then synthesizes all selected sources. It includes an outline and optional follow-up questions where detail is missing. Insufficient responses preserve tentative outlines/questions without saving a partial issue or advancing the editorial cycle. New factual answers belong in saved Brain Dump history; the writing screen never invents them.

Saved topic sets can be deliberately resumed without generation. Each draft uses the existing editor and #posts/draft/<id> URL architecture for editing, saving, reopening, refreshing, duplicating, copying and stale-revision protection. Newsletter editing supports 40,000 characters; generated issues are validated to 400–2,200 words and 28,000 characters. Existing Short Post and Long Post limits remain unchanged.

Sources are not silently reused in a later cycle. A user must select and review the sources and authorize each new request; currently authorized older conversations may be deliberately selected again. There is no automatic publishing, mailing, Beehiiv connection, research, ingestion or learned-profile training.

## Storage and safety

Four additive tables:
- newsletter_batches: durable stage, cycle, request, topic, provider/model and result records.
- newsletter_batch_sources: original distinct conversation identities, authorization revisions and source hashes.
- newsletter_selections: exact message identities, spans, original words and hashes.
- newsletter_drafts: separate editable text, immutable original candidate/provenance, revisions and duplicate lineage.

Feature marker: posts_storage_features.newsletter = 1. Global schema version remains 9. Existing tables are not rebuilt or reset. New namespace triggers on writing tables prevent identities colliding across formats; existing definitions and records are preserved.

Multi-source snapshots retain conversation IDs, message IDs, timestamps, order, input method, code-point offsets, exact selected words, source authorization revisions, optional approved style binding, chosen topic, outline and evidence. The editor exposes every original source link and message attribution; no fake primary conversation or daily session is used.

Content permission, source selection, optional reusable style and external transmission permission remain separate. Guidance is derived only from selected user messages. Reusable preferences are included only through an explicit opt-in and remain editable/resettable through the existing permission UI.

Source/profile revisions and exact request hashes are checked before admission, before dispatch, under the existing transmission fence, and inside the output transaction. Revocation or changed sources/style/cycle prevent stale topics or drafts being saved. Concurrent distinct draft requests can save only one successful issue for a cycle. Same-ID retries return the existing result even after that issue advances the cycle; no automatic retry occurs after a crash or failure.

## Actual provider path versus offline fixtures

Implemented provider-capable topic and issue request assembly, strict response schemas, exact source evidence validation and the existing fixed-destination bounded HTTPS transport. Both stages have independent durable one-attempt ledgers, no automatic retries, returned-model validation and recorded usage. Failed attempts remain spent.

Configured disabled policy:
- Model: gpt-6.1-sol, low reasoning, default service tier, store=false, truncation disabled.
- Topics: at most 1 attempt, 1,800 output tokens including reasoning.
- Draft: at most 1 separate attempt, 6,000 output tokens including reasoning.
- Serialized request: at most 31,904 bytes per stage; conservative input allowance 36,000 tokens.
- Inherited pricing assumptions yield $0.438 combined conservative estimate before taxes. This is not authorization to spend or a provider billing cap. Existing model/pricing policy expires November 1, 2026 and fails closed afterward.

The launcher accepts --format newsletter --describe or disabled preparation. It explicitly REFUSES --format newsletter --allow-live-writing before credential access. No new real provider activation or quality-evaluation session is being proposed. Short/Long gates retain their earlier behavior and remain unactivated.

Offline output is explicitly scripted, not AI writing. Topic labels use distinct exact source passages; the fixture issue assembles original selected words. It verifies the product/storage/permission path, not actual editorial synthesis or natural voice. It never substitutes an excerpt for a failed AI result. Synthetic fixture permissions authorize only fictional test records.

## Verification actually run

36 distinct Python checks passed:
- Newsletter service/storage/migration: 25.
- Newsletter provider, disabled launcher and fake-HTTPS path: 8.
- Affected existing Short/Long launcher compatibility: 3.

The strengthened populated-v9 migration test preserves ten daily drafts, three native Short Post drafts, one Long Post draft, original conversations, authorization revisions, BUILD records/checkpoints and original schema objects. All 14 old drafts remain readable; existing Short/Long drafts remain editable after migration. An injected migration failure rolls back all feature additions and permits a safe retry.

Other checks cover both readiness conditions and the exact 72-hour boundary; three messages versus three conversations; four-source synthesis; selected original words; missing/revoked sources; assistant exclusion; explicit style opt-in/reset; topic selection; invalid/repetitive topics; all-source evidence coverage; outlines/questions without invented partial issues; strict JSON/origin checks; independent external consent; paid default off; bounded policy/model validation; usage retention; atomic attempt limits; duplicate-click/lost-response idempotency; competing issue writes; stale revisions; exact save/duplicate/reopen/restart/export; and source/profile revocation before transmission and during pending results.

26 focused JavaScript checks passed:
- New Newsletter controller, not-ready states, source inspection/selection, consent, topic choice, retry/locking, outline rendering, saved-topic resume, original attribution and actual router: 12.
- Affected three-section workspace/history: 6.
- Selected common-editor counter and actual-router delayed-navigation/failure regressions, plus Newsletter 40,000-character save/copy: 6.
- Selected Long Post choice/provenance compatibility: 2.

Runs were focused on new or affected behavior. No unrelated full suite or previously accepted founder browser session was repeated. Provider tests use fake HTTPS and fictional credentials only.

Python syntax passed for 11 affected files; JavaScript syntax checks passed. git diff --check passed and the Git index remains empty.

## Isolated product preview

http://127.0.0.1:51598/#posts/newsletter

Disposable session: 8057a858594a4e9d88bad595b0c0fe69
Resume without replacement/reset:
python -B tools/preview_newsletter.py --session 8057a858594a4e9d88bad595b0c0fe69 --port 51598

This serves the real product UI with three explicitly synthetic saved V2 conversations and fixture-only permissions. It is not founder material, real AI output or a request for founder quality acceptance.

Read-only localhost smoke checks confirmed three eligible distinct sources, cycle due, valid assets/security headers and zero generated batches after page/API reads. No genuine conversation was copied or read to prepare it. Existing previews were not restarted.

## Affected files

New:
- src/newsletter.py
- src/newsletter_evaluation.py
- src/static/newsletter.js
- tests/test_newsletter.py
- tests/test_newsletter_evaluation.py
- tests/test_newsletter.js
- tools/preview_newsletter.py
- docs/posts-newsletter-verification.md

Bridges/documentation updated:
- src/db.py, src/posts.py, src/shared_writing.py, src/server.py
- src/static/app.js, src/static/index.html, src/static/posts.js, src/static/short-posts.js
- tools/serve_shared_writing.py, tools/evaluate_writing_ai.py
- tests/test_posts.js, tests/test_writing_workspace.js
- README.md, docs/posts-long-post-verification.md

Existing Short/Long generation services, their prompts and the bundled daily processor were not rewritten. BUILD and the separate Brain Dump/POSTS worktrees were not modified.

## Remaining integration boundary and next product capability

The genuine evaluation database and existing founder previews were left untouched. Activating this version on the genuine-data host still requires a controlled, backed-up additive migration and process restart; that was not performed here. Offline tests found no destructive migration or storage compatibility blocker. Real multi-day editorial usefulness, natural voice and semantic grounding quality remain unverified and deliberately deferred to daily ACC use, rather than treated as another acceptance gate now.

There were no credentials read, actual provider calls, paid requests, external ingestion, database resets, commits, merges, pushes or deployments. No launch checklist item was marked founder-accepted or production-ready.

Per the existing [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6), the next significant product capability after POSTS is LEARN: durably save real reading, notes, concepts, questions and reflections; resume from the exact last-read point with source attribution; and connect learning to meaningful projects/application. Identify a bounded LEARN implementation scope next. No LEARN implementation or writing-quality evaluation has been initiated.

## October 27 integrated-owner continuation

The existing services were reused to complete guarded four-owner format routing and honest owner-specific storage states. See [integration report](acc-writing-formats-owner-integration.md). This continuation is code-only/offline-verified; genuine format storage activation and real AI quality remain separate and unapproved.
