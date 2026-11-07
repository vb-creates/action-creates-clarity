# Approved founder writing system — November 7, 2026

CODE PREPARATION COMPLETE; NOT ACTIVATED. Existing integrated worktree only.
No restart, model/X/Notion request, credential-content read, permission change,
live database/cache write, schema migration, deployment or merge occurred.
Port8012 was untouched. Full engineering playbook remains unavailable locally;
this work used AGENTS.md, the prior two-page textual comparison, existing
implementation evidence and the founder's explicit November7 approval.

## Source and approval checks

The saved sources still matched the exact revisions and body hashes retrieved
and compared in the preceding authorized two-page read. No fresh remote read
was made or claimed:

| Authority | Verified revision (UTC) | Body SHA-256 |
| --- | --- | --- |
| Active Writing Intelligence,4108dd86df1b81a9afaad3a0046f36c4 | 2026-11-07T01:15:21.139Z | 2b693b137ea596c3dd51c718af7f10538409dad8e3e2283b2ffb6132e129a029 |
| Marketing Decisions,40c8dd86df1b81f7a6ccdbff0ee283df | 2026-11-07T01:15:19.548Z | 732e9cc73a3d134a3bf3afba2f20b72483faf622b7f586b4a885034fa9b75197 |

The new versioned mapping preserves all six application texts, source/card
references, ownership, rights, limitations and original approval bindings in
approval_history. The November6 mapping and research catalog were not edited.
New application bindings reference exact live-page revisions/hashes, require
the existing live owner grant, and fail closed on missing/stale/revoked sources.
No disconnected-seed fallback can activate these live-bound entries.

The new mapping has six applications and seven product decisions. It revises
cadence, fixed rotation and topic-first rules and adds founder-only positioning.
All102 research methods and117 discovered research records remain pending.

Mapping digest:29a1326c282a257be872529672a9a771a50405a8c45d35b22c455ac93c3c3a15

## Implemented behavior

- Stable seven-day founder calendar:35 base X slots plus14 optional slots;32 base
  short posts and three long posts, Tuesday/Thursday/Saturday slot5. Separate
  Sunday newsletter. Eight editorial categories match the approved working plan.
  Neither schedule nor topics regenerate on page load. Other owners receive no
  founder plan or90%-clear positioning.
- Existing TODAY conversation has a collapsible calendar/topic control. Normal
  model preparation now supplies the current slot, permitted interests/goals,
  actual user words, relevant owner-recorded context and allowed source refs.
  Model output supplies six distinct referenced topic choices, or one question
  asking for missing real material. No generated topic is a completed action.
- An explicit, same-browser/CSRF-protected choice is durably appended through the
  existing owner contribution store. It inserts no conversation turn and makes
  no model request. The founder may choose an offered topic or supply/change his
  own. Optional slots require confirmation of genuine material. Paused threads,
  stale selections, revoked dependencies and wrong owners fail closed.
- A draft response cannot declare the draft step before a saved choice. Topic
  replies cannot be saved as POSTS drafts. Saved choices, their corrections and
  source dependencies survive return visits. Subsequent revision questions keep
  the choice and owner positioning. Structured checks validate counts, distinct
  wording and allowed evidence references; semantic novelty, truthfulness and
  voice quality still require real model/founder evaluation.
- Existing POSTS handoff/edit/revision approval remains the writing interface.
  Short posts use existing short storage; long slots reuse existing long-post
  batches, lineage triggers and draft storage. No new tables are created.
  Original suggestion, source, calendar slot and topic choice remain attributable.
  Drafted/saved/approved never implies published. No publishing integration.
- Existing Notion review can retain calendar-to-decision hash consistency when
  preparing a later explicitly reviewed release. It was not invoked on live data.
  No bulk-confirm or cache release installation occurred.

## Exact changed files

New:

- [Versioned approved mapping](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/knowledge/approved-applications-2026-11-07.json)
- [Calendar, choice persistence and response validation](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/writing_system.py)
- [Existing-conversation calendar/topic controls](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/static/writing-system.js)
- [Focused Python checks](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tests/test_writing_system_update.py)
- [Focused browser fixtures](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tests/test_writing_system_update.js)
- This report.
- [Prepared review manifest](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/.test-tmp/writing-system-20261107-r1/REVIEW.json)

Modified:

- [Intelligence selection and live-binding eligibility](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/intelligence.py)
- [Daily request assembly/schema/pins](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/daily_marketing.py)
- [Bounded response-validation hook and saved metadata](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/conversation_ai.py)
- [Short/long POSTS handoff](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/marketing_posts.py)
- [Notion dependency pins and calendar review consistency](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/notion_connection.py)
- [Existing owner-scoped HTTP routes and asset activation marker](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/runtime.py)
- [Existing draft/approval browser controls](C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0/tools/founder_onboarding/static/marketing-posts.js)

No shared src/ application code changed. The new browser controls require the
new runtime marker; the old running runtime cannot silently expose the new flow.

## Verification and preservation

16 new Python tests passed, covering binding/history integrity, all seven days,
optional material, exact long/newsletter placement, real route/CSRF handling,
no fabricated saved user turn, topic-first validation, source expiry/revocation/
hash changes, owner isolation, paused threads, correction history, continuation,
mocked topic-choice/draft/POSTS flow and revision approval. Long handoff checked
idempotence and identical schema before/after synthetic persistence.

Four new browser fixtures passed. Four existing handoff/browser checks were
rerun because the handoff presentation changed; all passed. No unrelated broad
suite was run. A new gate regression found and corrected incomplete source
dependency checking. Fixture expectation/setup errors were corrected; no failing
focused check remains. The two affected request/continuation tests were rerun
after the final evidence-reference addition and passed. Python syntax checks
passed on changed modules.

Pre/post121 protected files matched exact SHA-256 and file identities, including
all four isolated databases, backups, access receipts, saved-control evidence,
allowances, Notion cache snapshots/head, original approval mapping and catalog.
The original8023 process remained PID21188 / creation134384901387659627 with its
exact existing launch. No HTTP/model requests, owner writes or restarts occurred.
The five-minute freshness policy was not changed. Cache/grant/allowance files
and original frozen evaluations remain unchanged.

## Remaining activation boundary

Prepared review manifest digest:
cda9c36f804b03f1b31858399d2808e0c7f25facf8aa43d133dee23da8a04bf4

This is code/release preparation, not installed runtime authorization. Source
revisions must still match at activation. New disabled-startup and Notion code-pin
reviews require separate guarded8023 activation approval. Paid AI remains disabled;
the expired original allowance is not renewed or rebound by this work.

The existing Notion credential binding includes its deployment-review digest.
Changing code pins changes that digest. A later activation must separately
authorize a guarded preservation/rebinding step for the existing encrypted vault,
or stop if continuity cannot be preserved. No vault content was read here; no
new OAuth, token refresh, credential binding migration or grant expansion was
performed. Do not assume a new code review alone preserves the OAuth binding.

After separately approved activation, the founder must explicitly refresh the
same authorized pages within the unchanged300-second freshness window to use
their bindings. A different source revision/hash must stop activation/retrieval
for review. No stale policy is bypassed. A real model session still needs its
own separately approved spending authorization and per-request consent.

Next founder action: review this code preparation and authorize the guarded8023-only
activation with paid AI disabled, including the required code-pin reviews and
preservation of the existing Notion authorization. Do not treat this report as
activation approval or as founder acceptance of AI writing quality.
