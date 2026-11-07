# ACC offline source-grounded intelligence — first slice

> Follow-up: [the conversation evaluation report](research-conversation-2026-11-05.md)
> documents the new optional synthetic conversation pipeline and separately gated
> real-model preparation. The catalog/selector below were preserved unchanged.

## Running path and scope

Refresh the existing private browser at **http://127.0.0.1:8023/workspace#today**.
Use the existing onboarding entry if that browser has not yet claimed the session.
The existing process **27924** and exact 8023 launch were checked read-only; health
returned 200. It was not restarted. Port 8012 was not queried, changed or restarted.
No real owner database, private conversation, credential or token file was opened
by this implementation/test work. The application continues to use its original
authorized owner context when its user opens the normal screen.

Existing components inspected: the founder journey/context and compact TODAY,
native conversation and save wrapper, completion/correction contract, existing
permissioned Notion retrieval, and social-discovery code. The last two are
personal-source/provider paths, not a shared methodology catalog. No existing
81-source/102-method catalog or selector was found. The new slice reuses the
compact TODAY, its real composer and its existing authenticated static-asset path.
No new app, port, API, schema, provider, permission or store was created.

## What was actually imported

Snapshot **2026-11-05.r1**, catalog SHA-256:
`c8aff16f1a924be9cc28dca6bbe620699f4e8a348708d8392a18ea492cd17605`.

- **81 source records: DK-001 through DK-081.** The master registry supplies the
  three early records. All **78 linked child source-study pages**, DK-004–DK-081,
  were successfully fetched through the existing Notion connector; their source
  metadata was extracted. DK-001/002 original project files and DK-003's original
  public article identity were not independently verified or imported as original
  media. These limits remain in their records.
- **102 actual method definitions: M01 through M102**, extracted from the current
  master, not placeholders made from ID ranges. Each retains its research-card
  excerpt/hash, master location, source graph, principle, applicability, available
  prerequisites/procedure/examples, ACC adaptation, limitations, attribution,
  related methods and review state. Missing fields remain explicitly unspecified.
  M15–M20 inherit DK-005 from their enclosing source section; that derivation is
  recorded rather than presented as an explicit per-card citation.
- **DK-075, DK-077 and DK-081 remain unresolved/non-actionable.** Their creator
  attribution is unverified. Partial captions, author articles, third-party
  summaries and secondary ACC analyses are distinguished. A complete author
  article is not labelled a complete video transcript. DK-020 preserves its joint
  conversation/speaker-attribution caution.
- Evidence quality is **reported by the research records**, not independent
  re-verification of 81 original videos. No original videos were downloaded and
  no full copyrighted transcripts or private course bodies were copied.

All 102 cards remain **research_pending**; **zero** were promoted to approved
production policy. 68 cards contain an explicit ACC adaptation; 61 currently
have a source-supported adaptation passing the conservative public-copy/capability
filter. They are possible *preview proposals*, not 61 approved strategies. The
remaining cards are still indexed/discoverable, with exclusion reasons, rather
than supplied with invented actions. Actual eligibility also depends on the user.

## Storage, reproducibility and traceability

Everything below is in the existing worktree:

- `tools/founder_onboarding/knowledge/notion-extract-2026-11-05.json`: authorized
  source metadata and method-card export; no full study/transcript archive.
- `tools/founder_onboarding/knowledge/catalog-2026-11-05.json`: normalized complete
  source/method graph, captured versions where returned, evidence/rights/review
  flags, original links and SHA-256 metadata/card fingerprints.
- `tools/founder_onboarding/build_knowledge.py`: standard-library offline compiler.
  A changed source export refuses to overwrite this snapshot; prepare a new
  version for source updates/review. `--check` compares deterministic outputs
  without writing. There is no automatic Notion sync.
- `static/method-selector.js`: shared read-only selector; `static/compact-context.js`
  is generated from the compact index, selector and `compact-context-view.js`.
  The entire index is available for discovery; it is not placed into an LLM prompt.

The runtime catalog is recursively frozen. Selection returns a trace with owner,
snapshot/hash, selected method/source IDs, card hashes, relevance scores/matched
terms, review status, mode and excluded-method reasons. It stays on the current
view host as ephemeral `accIntelligence`; no personal context or decision is
written into the shared catalog. Synthetic decision traces are saved separately
in `docs/source-intelligence-evaluation-2026-11-05.json` for inspection.

Internal research attribution remains intact. Normal recommendation text contains
ACC's proposed action/rationale, not research-author names or internal IDs. One
legacy curated inspiration default was filtered from onboarding to meet the new
branding requirement. Explicit user-selected inspirations and saved answers were
not deleted or rewritten. Commercial attribution/licensing review remains open.

## How selection works

This is deterministic **offline lexical retrieval and guarded selection**, not a
semantic model or a newly trained advisor. It examines the current saved question,
confirmed goals/interests, current task and unconfirmed carryover. The input must
belong to the currently selected authorized owner. Unsaved composer text is not
treated as a saved fact.

All 102 cards are searched, then ranked by specific current-request overlap with
their actual title, applicability, principle and documented ACC adaptation. Task
type and real readiness evidence affect ranking. Source evidence, missing safe
adaptation, deprecated status and prerequisites can exclude a tempting match:
networking needs a supplied public reference or relationship evidence; offers
need actual problem evidence; skills/interest combinations cannot assume skills;
newsletter tactics require corresponding work context. No post, reply, buyer,
relationship or outcome is fabricated to satisfy a prerequisite.

The default is explicitly **preview_proposal** mode. It labels the result as a
research option for the founder to review. **production** mode rejects all 102
currently unapproved cards. With no supported applicable option, it declines and
asks for a concrete question/source instead of falling back to model knowledge.
Existing consent, public-engagement-first, truthful outcomes and authentic writing
rules outrank historical source prescriptions. No imitation of a creator's voice.

## How TODAY uses it

The existing **What needs attention → A useful next step** is now supplied by
the selector. Its explanation states the provisional research status without
exposing internal research IDs or author branding. Clicking its existing
**Let's talk about this** puts that next step into the **same native composer**
for user review; it does not submit automatically or create another conversation.

The latest saved user turn updates selection after native conversation rendering.
Known onboarding confirmation boilerplate is not treated as a new user request.
Shared methodology remains separate from owner history. Existing daily task IDs,
wording, completion/undo receipts, notes, approvals, speech adapter and saved
conversation are unchanged. The four sections still start collapsed. Speak to me
continues its existing written/spoken briefing; this slice does not pretend the
new research option is an AI-generated conversational reply or voiced answer.

No restart was needed: the already-running 8023 service reads these authenticated
static assets on refresh. Its private-browser gate and CSP were not changed.

## Focused evidence

`node --test tests/test_acc_intelligence.js`: **14 passed**. The six disposable
synthetic scenarios select:

| Scenario | Selected internal card | Observed behavior |
| --- | --- | --- |
| Beginner with confirmed interests seeking direction | M38 / DK-010 | Organize genuine interests into a small useful connection; no invented business identity |
| Writer with actual supplied experience/notes | M101 / DK-073 | Source-aware exploratory drafting and the user's own voice |
| X networking with supplied public context | M64 / DK-019 | Thoughtful public contribution; no invented X fetch or DM quota |
| Product/customer discovery with a reported problem | M39 / DK-010 | Scope a feasible, consented small test; no proof of demand inferred |
| Returning user with unfinished work | M85 / DK-039 | Preserve the existing commitment and choose focused work/feedback |
| Insufficient evidence/request | No selection | Honest decline; no manufactured teaching |

Additional checks cover exact 81/102 ID coverage, real card hashes/source links,
unresolved and partial evidence, production approval blocking, missing public or
user-source prerequisites, frozen shared data, owner separation, stale selected
owner refusal, missing/unverified evidence despite a bad cached eligibility flag,
and the actual TODAY rendering path leaving original tasks unchanged. Public copy
is checked for internal author/ID leakage. No DB, provider or external call occurs
in these tests. No broad accepted onboarding/TODAY suites were repeated.

The compiler's `--check` and Node syntax checks passed. The existing 8023 process
and content-free health endpoint were verified without claiming its browser.
No private founder conversation was opened, and this is not founder acceptance
or a live-browser visual/interaction acceptance claim for the new knowledge path.

## Exact code/data changes

- New: `build_knowledge.py`, both versioned knowledge JSON files,
  `static/method-selector.js`, `static/compact-context-view.js`.
- Updated: generated `static/compact-context.js`, narrow wiring in
  `static/compact-today.js`, default-example filter in `static/onboarding.js`.
- New tests: `tests/fixtures/knowledge_scenarios.json`,
  `tests/test_acc_intelligence.js`.
- Docs: this report, synthetic evaluation JSON, README compiler guidance and a
  status link in `docs/today-compact-preview-2026-11-04.md`.

All source paths above under `static/` and `knowledge/` are relative to
`tools/founder_onboarding/`. Production `src/`, launch receipts, policies, hooks,
MCP bindings and all real owner databases were not modified. No deployment/merge.

## Limits and next founder test

**Still blocked/not claimed:** genuine AI-generated conversation, semantic
understanding beyond this bounded selector, comprehensive private-memory recall,
live X evidence, separate POSTS/BUILD/LEARN integrations, automatic source refresh,
method-level production approval, original-media gaps and commercial rights review.
No permission, paid model, X call or real-source ingestion was activated.

Read the current live playbook, integration blueprint, TODAY UX and marketing/
onboarding decisions before implementation, plus AGENTS.md/current worktree
reports and the spec-to-implementation skill. The full engineering playbook is
still unavailable locally and was not read. Research links:

- https://app.notion.com/p/40e8dd86df1b81d8b08bd95943c6cbad
- https://app.notion.com/p/40f8dd86df1b8122adbac01e302c7366
- https://app.notion.com/p/40d8dd86df1b81928d3bfdb450ec8362
- https://app.notion.com/p/40c8dd86df1b81f7a6ccdbff0ee283df

**Founder test:** refresh the existing 8023 TODAY in its usual private browser.
Use Type to me to save a real observation with the request “Help me turn this
experience into an authentic post: …”. Open What needs attention and review the
changed, explicitly provisional next step/why. Click Let's talk about this and
confirm it reaches the same composer without replacing an unsent draft or
changing your existing tasks. Offline conversation saves still work; an actual
AI-written answer is not enabled. No further activation or restart is required
for this bounded research preview.
