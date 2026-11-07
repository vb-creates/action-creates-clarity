# Linked-worktree Git and TODAY project envelope — code-only implementation

## Production TODAY connection — October 29, 2026, code implemented, not activated

This section supersedes the earlier "no route/startup path installs an envelope"
statement below. That earlier implementation report remains historical. This step
did not repeat real Git capture, Phase 4A discovery or chat-history retrieval.

The guarded launcher can now construct `TodayContextSelection` and supply it through
the existing `NativeAI(..., project_evidence=...)` argument. No genuine source plan
was created or installed, no production receipt was changed, and no service was
restarted. Source configuration is absent by default. Existing database schemas,
owner permissions, native conversation storage, BUILD, POSTS and LEARN are preserved.

### Exact source plan and authorization

The existing `--today-evidence` / `--approve-today-evidence` pair accepts either the
original frozen-document snapshot or a version-1 `today_context_selection` plan.
`load_project_evidence()` dispatches between them without collecting sources.
The plan has exactly these fields:

- `version`: 1; `kind`: `today_context_selection`.
- `owner`, `manifest_sha256`, `project_owner`, `project_id`.
- `authorization_revision`, aware `expires_at`, `max_age_seconds` (1–300).
- `git_grant`: null or the complete existing `LinkedWorktreeGrant` contract.
- `documents`: at most seven explicitly reviewed entries, each containing exactly
  `id`, `source_ref`, `source_sha256`, `summary`, and aware original `reported_at`.
- `unknowns`: at most ten bounded statements of missing information.

At least one source is required. The exact full plan digest is separately approved.
The Git grant must match the plan's project, consumer, manifest and authorization
revision, and retain its existing exact-root/pointer/identity checks and two metadata
scopes. Construction does not resolve or preflight Git roots. The launcher binds a
trusted reader to the exact approved configuration file; source callbacks recheck
its digest and expiry throughout collection and later validation. Missing/replaced/
changed/expired configuration fails closed. A browser cannot provide paths, grants,
callbacks, document summaries, founder confirmations or another owner's identity.

Only exact approved `docs/` references are checked, using the same bounded ordinary-
file/hash validator as the original frozen evidence. No scan or summary generation
occurs. Original report dates and approved summaries remain unchanged. Documents
become `implementation_report` records under `reviewed_document` sources, with
`verification: reported`, original reference/hash and a separate
`reported_implementation` category. Their freshness is historical; checking their
hash today never promotes their claims into current verified progress. Document
records cannot grant founder approval or become Git observations. Existing explicit
founder-decision/achievement and scoped approval categories remain distinct.

### Actual request path and refresh behavior

1. Startup and ordinary status/page opening offer only source-plan metadata. They
   do not capture Git or read the approved document bodies. The existing single
   optional project-context checkbox remains unchecked.
2. Selecting that option sends `project_context_plan_sha256` to the existing
   owner-scoped `/ai/prepare` route. It is mutually exclusive with the legacy
   `project_evidence_sha256` selection. Wrong owner, digest or request fields fail
   before capture. No new route or parallel context store is introduced.
3. `NativeAI.prepare()` reuses its existing durable request-identity tombstone and
   saves the exact user turn before capture. Only the new selected request invokes
   `capture_selection()`, using `hash_and_date_only=True`. A repeated identity does
   not recapture or duplicate the user message. A failed capture leaves the user's
   turn saved with a failed response state; its tombstone cannot silently retry.
4. The resulting immutable `ProjectContextEnvelope` passes through
   `NativeAI.snapshot()`. Its actual envelope digest—not the selection-plan digest—
   is retained in the existing ticket and exact request fingerprint. Git metadata
   has a distinct source, capture time and provenance from dated document reports.
5. The actual controller displays those categories/dates, escaped Git metadata,
   missing connections and the full serialized request/byte count before the
   separate unchecked transmission-consent control. The former disclosure patch
   is now implemented directly; it is no longer an activation patch to apply.
6. Preparation/send/save checks select and validate the same envelope. Git
   metadata or tracked working-tree changes, document changes, source revocation,
   expiry or freshness-category changes invalidate review. They never trigger a
   replacement capture inside an already reviewed request. Existing request and
   allowance revocation, source/correction fences, model/byte limits and source-
   linked reply diagnostics remain in use. Reopening a prepared review uses the
   same frozen request after source-plan permission/freshness checks, without Git
   or document-body reads. Send always uses full source validation, and a failed
   source check invalidates the cached envelope. Selected snapshot facts do not claim
   a continuously live connection.

Envelopes live only in a bounded 16-entry process cache. Restart or eviction does
not restore or recapture them. An unavailable prepared envelope is reported by the
existing owner route with its original cancellation ticket and a review-again
notice. The actual conversation and saved words remain accessible. Cancel then
explicitly retry the saved user turn to review new context, or retry without optional
evidence. Nothing is automatically resent and no user message is duplicated.
Legacy frozen-document prepared requests retain their existing restart behavior.

### Verification and limits

Focused synthetic Python checks cover factory/guarded-launcher injection without
startup reads, actual owner HTTP routes and isolation, document report attribution,
exact request bytes/hashes and durable provenance, one capture per request,
revocation/expiry, changed sources during a delayed reply, cache/restart failure,
preserved exact words and retry without duplication. One check runs the real Git
collector against a newly created disposable linked repository only. Existing
focused frozen-document/freshness/envelope checks remain passing. Actual-controller
JavaScript checks now read the implemented source directly, without historical
activation manifests or ignored pending-patch artifacts.

The final focused run passed **42 Python checks** (16 selection/production-path,
10 existing TODAY request, 7 source freshness and 9 envelope checks). The UI run
passed **9 JavaScript checks** (5 request/selection/recovery/provenance and 4 existing
TODAY/controller checks). No broad suite or genuine browser/runtime acceptance was
performed. Two UI assertions were corrected to match the notice's actual
`textContent` and the existing numeric HTML-entity escaping. Neither correction
changed product behavior or relaxed escaping.

Historical Codex reports are NOT installed by this adapter. In particular, the
previous `acc-posts-v1` handoff is not current integrated-worktree evidence. Live
Codex ingestion, journal/index reads, cross-owner BUILD history, business metrics,
independent feature verification and real-model usefulness remain unavailable.
No new production database, context ledger, permissions or automatic ingestion was
added. Saved reply provenance uses the existing native response diagnostic.

### Smallest next separately approved step

Approve preparation/review of one new explicit source plan: exact integrated Git
roots and fresh identity/pointer preflight, revision/expiry and bounded on-demand
capture/revalidation scope; plus exact selected document summaries/hashes/dates and
their retention/transmission scope. Earlier one-shot captures do not grant this
standing access. No new grant is supplied by this code-only change.

Installing that plan with repinned code and a guarded restart remains a separate
activation. A valid native AI allowance/credential scope and each exact in-app
transmission approval are also separate; this step creates none and calls no
provider. Existing native conversations and other product areas require no migration.

## Earlier collector/envelope implementation report (historical)

October 29, 2026. Active integrated worktree: C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0. Branch identity from existing task context is codex/acc-posts-phase4b-integration; no branch, commit, owner store, receipt or process was changed.

## Implemented

src/local_git_adapter.py now has LinkedWorktreeGrant, collect_authorized_linked_git and revalidate_linked_git_snapshot. The collector reuses the existing fixed-command Git runner, safe environment, no hooks/filters/network, tracked-index/lstat working-tree detection and five-second budget. The existing persistent BUILD path reuses the extracted reader and retains its original storage behavior; the new linked path is read-only and in-memory, with no database or checkpoint argument.

A linked source requires an exact approved grant hash, source ID, TODAY purpose, the two metadata scopes, owner manifest, existing project anchor and consumer owner, authorization revision, device/inode identities for the worktree/.git pointer/per-worktree Git directory/shared root, plus hashes for the .git, commondir and backlink pointer files. A trusted callback must explicitly attest that complete binding before source access and throughout capture. It cannot be enabled by a browser payload, an old BUILD authorization, a constructor default or a truthy metadata object.

The pointer must resolve to the exact approved per-worktree registration under the approved common root's worktrees directory; commondir and the reverse gitdir pointer must agree. Local-volume, no-reparse, no-hardlink and bounded configuration checks apply. Shared directory components are checked with lstat before nested probes, avoiding alias-following existence checks. Other worktrees' registration directories and working-tree contents are not scanned. Shared objects/refs use a combined 10,000-entry limit. External object alternates, graft files, configuration includes and unsupported reference stores are rejected. Inherited Git redirects are removed; explicit approved GIT_DIR/GIT_COMMON_DIR/GIT_WORK_TREE/GIT_INDEX_FILE prevent core.worktree or environment settings selecting another checkout.

Capture fingerprints metadata across the entire read and retains exact source/project/consumer/revision/grant/evidence hashes and source/capture times. It returns at most 12 tracked-change paths, with omission counts. Untracked and protected contents remain excluded. Revalidation rejects permission changes, replaced metadata, changes during collection and new tracked working-tree state after review. PermissionError and stale-snapshot conflicts are preserved rather than wrapped as generic I/O failures. Git data never asserts passing tests, completion, deployment or business results.

src/today_project_context.py now defines a bounded ProjectContextEnvelope and a converter for the actual Git collector output. It uses the existing NativeAI optional project_evidence interface; no additional endpoint, source reader, journal parser, SQL scope or launcher activation was added. The prepared TODAY instructions in src/today_context.py recognize the typed envelope without pretending that unlisted sources were accessed.

The envelope retains source and record IDs, original event/capture/check dates, authorization revisions, project/owner bindings and original provenance. Separate categories represent observed Git state, Codex-reported progress, explicitly attested founder decisions/achievements, historical/stale evidence, unknown information and unresolved approvals. Git data has a restricted metadata-only schema. Codex records remain reported and preserve thread/segment/line/offset/hash locators. A confirmed label needs an explicit user confirmation record/scope plus a trusted record attestation; assistant wording or a caller boolean is insufficient. Founder-confirmed achievements are not independent outcome verification.

An approval is resolved only by an attested user decision referring to that exact request and scope. Unknown means absent from the supplied evidence, not absent in the business. Old event dates remain old even if a source is checked today. Freshness expiry or an evidence-age category change invalidates the reviewed envelope rather than silently changing its request contents. Each selection rechecks source authorization and record/snapshot validity. Returned payloads are copies; stable frozen payloads retain their exact request hashes.

Envelope limits: 20 records, 12,000 serialized UTF-8 bytes and 4,000 characters per source text. Git freshness is bounded to at most 300 seconds. The existing Codex ingestion limits remain unchanged: 8 files, 128 frames and 2 MiB per file pass, 64 KiB line limit, 4,000-character text. No ingestion was performed.

## Verification

23 focused checks passed: 14 in tests/test_linked_git_context.py and 9 in tests/test_today_project_context.py. All Git commands used disposable synthetic repositories except the initial workspace check disclosed below. Tests cover actual linked-worktree reads, ordinary-reader compatibility, config/command hardening, pointer/backlink/root swaps, local-volume/entry budgets, hardlinks/alternates, revocation and concurrent changes, post-review tracked changes, concurrent source/consumer isolation, evidence classes, scoped approvals, wrong owner/revision, expiry, stable hashes, content limits, sensitive content rejection and actual NativeAI request assembly with no source installed by default.

Initial failures identified overly broad OSError wrapping of permission/conflict exceptions; that was corrected. Windows hidden .git fixture edits were changed to update the existing handle. The native-store stub was corrected to return a fresh context on each request, matching the real store. No accepted broad suite was repeated. Syntax and whitespace checks used plain file reads, not Git commands. Existing prepared NativeAI/launcher files and served frontend files were compared with recorded hashes and remain unchanged.

## Inactive by default / remaining boundary

No genuine grant was created, no collector was run on genuine sources, and no route/startup path installs an envelope or follows shared roots automatically. The existing app was not restarted or repinned. No real database, checkpoint, credential, private journal or historical BUILD content was accessed by the new feature/tests. No provider was called. No other worktree was edited. This is implementation readiness, not current project awareness or founder usefulness acceptance.

Boundary exception: the initial routine workspace check invoked git branch --show-current and git rev-parse HEAD against the real integrated worktree. Those commands resolve Git metadata and therefore exceeded this step's no-real-shared-metadata restriction. No live collector scan or source activation followed. Subsequent Git executions were fixture-only; the exception is disclosed rather than claiming zero genuine metadata lookup.

## Exact minimal next source authorization

Authorize a Git-only, read-only preflight and one bounded in-memory observation, for TODAY project context, of:

1. Worktree C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0: its .git pointer and non-sensitive tracked filesystem/index metadata only; no file contents, private/untracked material or other checkout.
2. Pointer-named registration C:/Users/Vaibhav/Documents/Codex/2026-09-04/action-creates-clarity-v0/.git/worktrees/action-creates-clarity-v01: verify identity, HEAD/index, commondir/backlink and bounded selected configuration safety checks.
3. Proposed shared root C:/Users/Vaibhav/Documents/Codex/2026-09-04/action-creates-clarity-v0/.git: verify the actual commondir target before use, then only required shared configuration/ref/object metadata plus safety probes. Do not scan other worktree registrations, original working-tree files, journals or credentials. Configuration is inspected for unsafe redirects/includes, never used to load credentials or execute helpers.

Bind the new source identity to existing project history/c3be0a7e-e345-474e-8142-b49c8dbd5882 and consumer native-later, with scopes exactly repository_metadata and working_tree_status, purpose today_project_context and an explicit revocable revision. Do not rewrite the old original-checkout source ID or its history. Pin actual root identities and pointer hashes only after this preflight permission exists. Retain only the private metadata binding/provenance proposal unless further retention is explicitly approved.

That authorization need not include Codex journals, BUILD conversation/evidence text, database writes, ingestion/checkpoints, automatic refresh, paid AI or a restart. Installing a real standing grant and the batched code into the guarded application remains a later explicit activation operation. Trusted source/record callbacks must be backed by that real grant; the test attestors are not production authorization. The implemented envelope can carry those future sources but does not manufacture them now.
