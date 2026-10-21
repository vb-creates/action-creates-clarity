# POSTS V1 + current Phase 4B: bounded offline rehearsal

**Result: PASS for the authorized offline rehearsal, October 20, 2026.**
This is synthetic integration evidence, not release approval, live-ingestion acceptance or publication-quality user acceptance.

## Preserved inputs and isolation

- Rehearsal worktree: `C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0`.
- Detached HEAD: `327fec6759fc624e59e4688cb9dfdfc4fee40c99`. No branch was merged or advanced; no commit, push or cherry-pick.
- Latest original BUILD/Phase 4B source layer: 16 allowlisted source/test/documentation files over `e34a1697ced0d0fc0a236e6cc64383922a645131`.
- Source-only copies: `.rehearsal/phase4b-source/`; byte counts and SHA-256 values: `.rehearsal/source-manifest.json`.
- Manifest SHA-256: `17378bed55b141fd2ba2251ba3f91fad5b7350b588a4f857454bd59b7d5cda8e`.
- No credentials, dotenv, databases, backups, runtime journals, private Codex history or temporary artifacts were copied into that source snapshot.
- The existing POSTS, original BUILD and Brain Dump V2 worktrees were read only. The final preservation check records their unchanged status inventories, original HEADs and Phase 4B source hashes.
- Worktree creation did not grant ordinary sandbox write access. The approved elevated write probe passed; writes were limited to the new worktree. Screenshot transfer used the permitted visualization directory as temporary staging, then moved into this worktree.
- Brain Dump V2 was not integrated. Its future issues are recorded separately in [posts-phase4b-future-brain-dump.md](posts-phase4b-future-brain-dump.md).

## Reconciliation

README, database and server changes had disjoint edit sites and were reconciled without dropping either feature. The remaining Phase 4B files were copied byte-exact. Production authorization logic, revision fences, frame budgets, checkpoint/segment handling and diagnostic refinements remain the Phase 4B implementation.

POSTS retains its separate writing store, immutable source snapshots, strict request validation and status-only candidate PATCH. Its controller/router files and actual-router regressions remain the committed POSTS implementation.

The known test conflict was resolved only in this worktree: the legacy POSTS fixture still seeds schema version 8, while its expected version after initialization is 9. Phase 4B owns that upgrade. The restart-test child also enters the rehearsal offline guard.

No new production feature or cross-context source adapter was added.

## Explicit offline controls

`tools/rehearsal_runtime.py` skips dotenv before app imports, clears provider settings, points temporary work at this worktree's `.test-tmp`, rejects external socket/DNS connections and rejects nonfixture SQLite/journal access. SQLite and journal-shaped fixtures are confined to disposable directories.

Server startup catch-up and project-open ingestion are explicitly replaced with disabled functions during tests and browser preview. Direct Phase 4B ingestion regression calls run only against fictional temporary fixtures, to verify existing authorization boundaries.

`tools/rehearsal_preview.py` creates a new synthetic database, disables providers and discovery, rejects connected authorization/ingestion mutations and permits the existing synthetic BUILD exploration lookup. No ordinary `run.py` server was launched. Both preview processes were stopped. Windows interruption left two temporary preview directories; their resolved paths were verified within this worktree's .test-tmp and they were explicitly removed. Final verification found zero disposable SQLite databases.

The first preview overblocked the harmless exploration lookup and displayed an error at BUILD home. The allowlist was corrected; the final browser pass opened BUILD home and the project successfully with connection controls unchecked. This was a preview-harness correction, not a production authorization change.

## Automated evidence

| Command | Result |
| --- | --- |
| `python -B tools/rehearsal_tests.py` | **68 passed**, no failures/skips. |
| `python -B tools/rehearsal_tests.py test_rehearsal_integration.RehearsalIntegrationTests.test_install_posts_on_populated_phase4b_only_v9_database` | **1 additional test passed**, no failures/skips. |
| `node --test tests/test_posts.js tests/test_build_codex.js tests/test_build_git.js` | **37 passed**, including all 21 POSTS tests and four actual-router delayed-navigation regressions. |
| Changed/rehearsal Python AST checks; app/posts/BUILD Codex JavaScript syntax | Passed. |
| `git diff --check` | Passed. |

The first Python command comprises 15 POSTS tests, six new cross-feature tests, 13 BUILD Git database tests, 21 BUILD Codex context tests and 13 selected Phase 4B ingestion regressions. The additional migration test brings the unique Python total to **69**; the full application suite was not repeated.

Coverage includes:
- Fresh version-9 initialization with both features.
- Installing POSTS on a populated Phase 4B-only version-9 database.
- Legacy POSTS metadata repair on populated version 9, repeat initialization and restart.
- Exact preservation of BUILD projects, authorization revisions, sources, evidence, context links, checkpoints and ingestion status through writing migration and duplication.
- Exact saved writing and source quotes, mixed AI/local recovery metadata and rationale, export, stale revisions, atomic rollback, independent copies and real child-process restart.
- Metadata consent not expanding to ingestion; revocation, stale authorization and checkpoint CAS checks; atomic evidence/checkpoint rollback; no Codex context in writing or BUILD AI prompts.
- Startup/project-open suppression and denial of external networking/nonfixture databases.

## Browser evidence

The actual integrated app used two fresh disposable previews; the final corrected preview verified:
1. BUILD home and existing synthetic project open in the same application.
2. Git and Codex controls are not connected, with unchecked consent and disabled authorization buttons.
3. Navigation back to POSTS lists the synthetic daily session.
4. A builder journal starts from a local-recovery candidate in an AI-mode session.
5. Save preserves leading spaces, multiline text and emoji at revision 2.
6. Refresh reopens the text; Duplicate mounts a separate revision-1 copy; clipboard readback equals the exact saved text.
7. The copy retains source quote, original candidate, fallback rationale and parent revision.

The injected-delay/failure cases were verified by the actual-router JavaScript regressions in the integrated source; they were not redundantly repeated in the browser.

![Synthetic shared BUILD UI with explicit unchecked consent](posts-phase4b-build.png)

![Saved and duplicated journal with local-recovery provenance](posts-phase4b-writing.png)

## Remaining limits and next action

No remaining POSTS + Phase 4B integration blocker was found within this bounded offline scope. The rehearsal remains an uncommitted disposable checkout, and the original three worktrees remain preserved. No live journals, providers or production database were used. The Master Launch Checklist was not changed or marked complete.

Live Phase 4B evidence acceptance, POSTS-specific connected-context consent, authentic user writing acceptance and Brain Dump integration remain separate roadmap gates.

**Exactly one next action:** obtain an independent focused acceptance review of this rehearsal's combined diff, offline guards and migration/browser evidence before authorizing an integration commit.
