# Your Writing Voice — Phase 1 UI correction

Date: October 21, 2026 (Asia/Calcutta).
Worktree: `C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0`.
Branch: `codex/acc-posts-phase4b-integration`; HEAD remains `f066bbc8961a936ebc728a3068374937ad1fe1b8`.
Status: bounded UI correction implemented and offline checks passed. Founder UI acceptance and real-AI quality acceptance remain pending. No commit.

## Product correction

- `#posts` is now **Your Writing Voice**, with an explicit saved-source picker and three visible product formats. No source is automatically chosen and no generation occurs on opening or refresh.
- **Short Posts — Phase 1** is the active workflow. Selecting a source opens the same workspace, with its exact-text selection, separate consent and optional guidance. Selected text is summarized by character count; its duplicate exact-text view and guidance are collapsed until needed.
- **Long Post — Coming next** explains source-supported topic selection and one substantial post. It explicitly says these features are not implemented and has no pretend generation control.
- **Newsletter — Planned** explains the three-day cycle, minimum three distinct authorized Brain Dumps and three future topic suggestions. It explicitly says eligibility/topic/generation behavior is not implemented.
- The desktop CSS provides three columns; tablet layouts put Short Posts above the two planned formats, and narrow layouts stack the formats. A compact format overview remains above the workspace.
- `#posts/history` is a separate **Drafts & History** route. It retains every saved draft URL. Scripted-origin drafts are in a collapsed developer archive, not mixed into personal writing. The old excerpt/candidate creation form remains available below the workspace in a collapsed manual-writing area.
- Actual AI results appear as individual saved post cards with direct access to the existing editor for editing, saving, reopening and copying. Only the latest nonmock request is reviewed in the workspace; older saved writing remains in History.
- Source/generation details are collapsed by default. The editor additionally reads the existing generation ledger to show recorded model/guidance when available. It never infers generation mode from the parent session, and local recovery stays labeled as local recovery.
- Scripted results and their button are confined to an explicitly labeled, collapsed **Developer checks** area. In the existing mock-only preview, the normal AI Generate action stays disabled even after selection and consent. The developer action still requires explicit selection and permission, and cannot call an external provider.
- Human-readable states distinguish AI drafts, scripted checks, local excerpts, local recovery, pending/interrupted requests, failures, unavailable generation, insufficient material and unknown generation metadata. Incomplete/failed/unknown-status responses do not render saved-post cards as successful output.

## Changes limited to this correction

Application UI:
- `src/static/posts.js`: workspace, source picker, separate history, collapsed manual tools, editor labels/read-only generation metadata hook.
- `src/static/short-posts.js`: compact composer, honest state presentation, mock separation, result cards and read-only provenance display. Request payload, consent reset and persistent idempotency keys are retained.
- `src/static/app.js`: primary/history route mounts and source catalog handoff. The accepted draft route and awaited Duplicate handoff are retained.
- `src/static/styles.css`: scoped workspace, cards, consent and responsive layout styles.

Tests/documentation:
- `tests/test_short_posts.js`: existing controller cases retained/adapted, plus five mock/status/provenance regressions.
- `tests/test_writing_workspace.js`: six new workspace/history/actual-router/preserved-editor tests.
- README instructions, this report/screenshot, and a historical-report notice.

The following six files are byte-identical to their values at the start of this correction: `src/db.py`, `src/server.py`, `src/posts.py`, `src/processing.py`, `src/writing_generation.py`, and `tools/rehearsal_runtime.py`. The existing preview launcher and existing `tests/test_posts.js` are also unchanged. This correction does not rebuild the backend or change schema, generation prompts, authorization, provider routing, export, revision protection or ingestion behavior. The earlier uncommitted Phase 1 backend implementation is preserved.

## Targeted verification

| Command | Actual result |
| --- | --- |
| `node --test tests/test_short_posts.js tests/test_posts.js tests/test_writing_workspace.js` | **42 passed**, no failures/skips: 15 generation/UI tests, all 21 existing POSTS tests, six workspace/history tests. |
| `node --check src/static/app.js`, `src/static/posts.js`, `src/static/short-posts.js` | Passed. |
| `python -B tools/rehearsal_tests.py test_writing_generation.ShortPostTests.test_permission_source_and_context_boundaries test_writing_generation.ShortPostTests.test_concurrent_retries_have_one_provider_call_and_one_batch test_writing_generation.ShortPostTests.test_exact_edit_duplicate_export_and_restart_preserve_lineage` | **3 passed**, mocked providers and disposable databases only. |
| `git diff --check`, final new-text whitespace checks | Passed. |
| Protected-backend SHA-256 comparison and original disposable-record hash comparison | Passed. |

The unchanged 21-test POSTS group includes the four actual-controller/actual-router delayed navigation and failure regressions. New actual-router coverage verifies that source choice is explicit, history uses only GET, direct old draft URLs reopen exact text, and late history responses cannot replace a newer workspace route. New metadata tests reject promotion of per-candidate local recovery to AI and prevent late responses from modifying a detached editor.

The prior 37 Python Phase 1/integration passes remain earlier evidence. The broad suite was not repeated for this UI-only correction.

## Browser and preservation evidence

Existing loopback preview reused: `http://127.0.0.1:64779/#posts`.
Existing preview process: PID `13668`. It was not stopped or restarted.
Existing marked disposable database:
`.test-tmp/short-posts-preview-13f2aa045393491bb4ff3f24178fb1ea/preview.sqlite3`.

Browser checks verified:
1. Primary workspace opens at the top, with all three format labels and no old draft list before it.
2. Source selection alone makes no generation request. Opening a selected source shows an unchecked permission control.
3. Normal AI generation stays disabled in this mock preview. Old scripted results stay behind the closed developer section.
4. History retains access to all seven pre-existing scripted drafts at their original URLs. An existing revision-2 draft reopened with its original exact text and explicit scripted label.
5. One deliberate developer check with synthetic material created three new test drafts. Results were confined to Developer checks and explicitly marked not AI writing.
6. Only one newly created draft was edited, saved at revision 2, reopened after refresh and copied. Its original quote/candidate/rationale and explicit guidance remained accessible in provenance.
7. The preview was returned to the clean `#posts` entry for founder review. Narrow responsive layout was inspected in the in-app browser.

Read-only hash verification confirmed all pre-existing records remained exact: **1 source session, 7 writing drafts, 3 generation batches and 6 candidates**. The only added records were the deliberate synthetic developer check: **1 batch, 3 candidates and 3 drafts**. The database file identity is unchanged, schema remains 9, foreign-key checks pass and connected-source counts remain zero. No database was reset, replaced or deleted.

External networking/providers, dotenv loading, connected discovery and startup/project-open ingestion remain disabled by the unchanged preview/offline guards. No real journals, production data, credentials or other worktrees were accessed for implementation/testing.

![Corrected primary workspace in its responsive layout](posts-phase1-workspace-corrected.jpg)

## What still needs real-AI acceptance

This offline preview demonstrates the product layout and safe workflow, not writing quality. The existing service records only AI/mock batches; it returns unavailable/failure without substituting excerpts, while legacy draft provenance can additionally identify offline/local-recovery outputs. No new fallback mechanism was added.

A separately approved real-AI session must deliberately select authentic user material, review the exact span and guidance, grant permission before transmission, verify actual recorded model/provider provenance, and assess whether 3–5 genuinely distinct posts preserve the user's voice and facts. Semantic fidelity and publication value cannot be accepted from scripted excerpts or structural tests.

Long posts, newsletter eligibility/generation, learned voice profiles, automatic learning and a direct Brain Dump V2 source adapter remain unimplemented. No publication, deployment, merge, push or commit is included.

Next gate: founder reviews the corrected UI; real-AI writing evaluation still requires separate explicit authorization.
