# POSTS V1 durable writing milestone — verification

Verified October 20, 2026, in `C:\Users\Vaibhav\.codex\worktrees\acc-posts-v1\action-creates-clarity-v0` on `codex/acc-posts-v1`, based on commit `e34a1697ced0d0fc0a236e6cc64383922a645131`. Changes are uncommitted.

Scope references: the existing Codex conversation **Audit POSTS V1 workflow**, its approved implementation follow-up, and the read-only [ACC — Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6). The checklist has not been edited or marked complete.

## Duplicate destination-loading fix — October 20, 2026

The final focused review found that Duplicate's POST guard ended before the destination route mounted. This follow-up changes only that handoff, its retry behavior, and targeted verification; the prior Reopen, provenance and persistence implementation is retained.

- Duplicate now awaits the actual router's completion promise. The existing editor stays readonly/pending through both data refresh and destination GET. The router retains its active-editor/unload guards and commits the new URL only after mounting the copy.
- Immediately before mounting, the router checks the controller's original editor identity, input version and text. Any late input cancels replacement, leaves the source URL/editor/revision basis intact and keeps the new words visible.
- A failed refresh or destination GET leaves the source DOM intact. The controller displays the load error, restores editing and exposes **Retry opening saved duplicate**. Retries reuse the already-created copy rather than issuing another duplicate POST. Local edits must be saved before retrying; they remain on the original record while the copy keeps its earlier snapshot.
- Four new regressions execute the actual production `route()` and `refreshData()` functions with the actual POSTS controller. Network/DOM surfaces alone are fixtures. They cover the exact previously missed interval, both fetch stages, late input, failure recovery, saving preserved edits, and successful retry with exactly one duplicate POST.

| Focused verification | Result |
| --- | --- |
| `node --test tests/test_posts.js` | **21 passed**, including the four router-aware regressions and all existing Reopen/provenance controller tests. |
| `node --check src/static/app.js` and `node --check src/static/posts.js` | Passed. |
| AST syntax check for `tools/preview_posts.py` | Passed. |
| `git diff --check` | Passed. |

The full suites were deliberately not repeated. No Python database/schema/provider code changed in this follow-up; the earlier 300 Python passes/1 skip remain prior evidence, not a newly rerun result.

Browser regression used `tools/preview_posts.py --review-navigation` with fresh synthetic data. After the successful duplicate POST, the original URL remained visible and the textarea was readonly with “Opening saved duplicate… Editing is paused.” Keystrokes did not change its text. Injected failures during refresh and destination GET restored the same editor and allowed editing/saving; retries reused the existing copy. A final delayed retry mounted that copy with its original saved snapshot, while the separately saved edits remained on the original draft (reopened at revision 3). The preview log recorded exactly one Duplicate POST across both failures and all retries. Source/copy provenance remained readable. No external API/provider calls were made.

![The original editor stays protected during destination loading after the POST succeeds](posts-v1-navigation-fixed.png)

## Review fixes — October 20, 2026

Both findings from the independent review have been addressed in this same uncommitted POSTS branch. These results supersede the initial test counts below. Another focused acceptance review is the next gate; this report does not mark the Notion checklist complete.

- **P1:** Duplicate/Reopen set the textarea readonly and display “Editing is paused” while pending. Success/failure restores editing. Response-time text/version checks also preserve late input events: Reopen keeps the old revision basis and does not overwrite newer edits; Duplicate keeps the editor open, retains the newer edits and explains that the saved copy can be found in the session's writing list. Save still permits typing during its request.
- **P2:** Validated live results carry locally assigned per-candidate generation metadata outside the model's JSON object. Each actual local replacement is recorded as `local_recovery`; untouched live candidates are `ai`; locally built offline results are `offline`. Candidate creation never derives a mode from the parent session. The original candidate rationale is snapshotted, displayed, protected from updates, and retained by save/duplicate/export/restart.
- **Compatibility:** Additive `content_candidates.generation_mode` defaults to `unknown`; `writing_drafts.candidate_rationale` preserves the original explanation. The first POSTS schema upgrades inside a write transaction, matches legacy draft provenance to its source candidate, repairs unsupported inherited modes, and reinstalls the expanded immutable-provenance trigger. The established application-written local-fallback marker identifies legacy local recoveries; other legacy candidates stay unknown. Text, source quotes, revisions, timestamps, parent links and BUILD consent/version fields are not rewritten. Synthetic rollback tests verify that a failed migration restores the prior columns and provenance guard.

| Final command | Actual result |
| --- | --- |
| `python -B tools/test_offline.py discover -s tests` | 301 run: **300 passed, 1 existing Windows symlink skip**, no failures. |
| `python -B tools/test_offline.py discover -s tests -p test_posts.py -v` | **15 passed**, including mixed live/local-recovery output through a mocked provider, legacy unknown modes, migration repair/rollback and preserved provenance after save/duplicate/restart/export. |
| `python -B tools/check.py` | Syntax checks and **49 Node tests passed**, including **17 POSTS tests**. The seven added POSTS tests cover delayed success, late input, delayed failure for both Duplicate/Reopen, plus mixed-mode rationale rendering/escaping. |
| `git diff --check` | Passed. |

Browser regression used only `tools/preview_posts.py --review-races` and a fresh synthetic database. Verified readonly/pending status and blocked keystrokes during both operations; a delayed failed Reopen kept the complete unsaved text and unlocked editing; saved/reopened it successfully; a delayed failed Duplicate retained the saved text and unlocked editing; retry opened an independent duplicate with the same text and local-recovery rationale. Reload encountered the fixture's deliberately injected GET failure on the duplicate; Try again reopened the exact saved text, and clipboard readback matched. The second candidate in the same parent session displayed local recovery, while the first displayed its separate AI fixture mode/rationale. No inference was performed.

![Duplicate pauses editing while a synthetic response is pending](posts-v1-pending-fixed.png)

![Duplicated writing retains the corrected local-recovery rationale](posts-v1-provenance-fixed.png)

## Implemented behavior

| Step | Result |
| --- | --- |
| Select material | Posts lists existing sessions. A session exposes only its immutable raw thoughts, answered user clarification, and original candidates as starting material. Text selection preserves exact source spans, including CRLF source offsets. |
| Start writing | Create an X post or builder journal from that selection or a candidate. Local excerpts are labeled; candidate mode, original candidate text, source quote and source kind are snapshotted. No AI request is made. |
| Edit/save | Separate SQLite `writing_drafts` records preserve originals. Exact submitted text, timestamps and monotonically increasing revisions persist. Source/provenance fields cannot be overwritten. |
| Reopen | Direct draft URLs and a session-specific saved list reload SQLite text. A real subprocess stop/start test verifies restart persistence, including whitespace, line endings and Unicode. |
| Duplicate | A new independent record starts at revision 1, keeps source provenance and records its saved parent ID/revision. The operation rejects a stale parent revision. |
| Copy | Copy fetches and checks the saved revision first. Unsaved edits disable copy/duplicate. Clipboard failure exposes readonly saved text for manual copying. Publishing remains manual. |

`PATCH /api/posts/{id}` now accepts only `{status}` and returns 400 when text or unknown fields are supplied. It cannot silently discard edits. Writing creation, save and duplicate validate exact field sets, types, supported formats, source membership, ID/revision bounds, Unicode and length. POSTS JSON rejects duplicate keys and non-finite numeric constants. Stale writes return 409. The existing loopback/Origin boundary also applies to writing routes.

X drafts use the existing ACC URL-aware weighted 280-character rule. Builder journals allow 10,000 Unicode characters; both have a physical text ceiling of 10,000 characters. Initial excerpts may be shortened with full source provenance retained; subsequent edits are rejected rather than truncated when over the limit. The writing table is installed additively/idempotently without changing BUILD's schema-version sequence. JSON export includes writing records under their source sessions.

## Initial automated verification (before review fixes)

| Command | Actual result |
| --- | --- |
| `python -B tools/test_offline.py discover -s tests` | 297 tests run: 296 passed, 1 existing Windows symlink skip; no failures. |
| `python -B tools/test_offline.py discover -s tests -p test_posts.py -v` | All 11 POSTS tests passed, including HTTP lifecycle, real process restart, independent duplication, concurrent database connections, source boundaries, rollback, strict API inputs and original-record preservation. |
| `python -B tools/check.py` | Python/JSON/JavaScript syntax passed; all 42 Node tests passed, including 10 POSTS controller tests. |
| `git diff --check` | Passed. |

The offline runner disables `.env` loading before configuration import, clears provider settings, and denies external DNS/socket access in the test process. Tests use temporary synthetic databases and mocked providers. Windows sandbox temporary-directory access failed on the first attempt; the approved disposable-test rerun passed. Branch creation likewise required the approved write to shared Git metadata outside this worktree's sandbox root.

## Synthetic browser acceptance

The disposable `tools/preview_posts.py` server skips `.env`, uses a fresh temporary database, disables providers, and permits only POSTS mutations. Browser actions verified:

1. Selected a user-authored excerpt and created an X draft.
2. Edited/saved leading whitespace, multiline text and emoji; refreshed and read back exactly the saved value.
3. Clicked Copy saved draft and read back the exact synthetic clipboard output.
4. Duplicated the saved X draft; checked independent ID, revision 1 and identical text.
5. Started a builder journal from the original candidate; saved/reopened 324 characters, then a 354-character revision.
6. Opened a second tab. Saved a newer revision in the first tab; a stale save in the second returned a visible conflict, retained its local edit, and disabled copy/duplicate until reopening.
7. Reopened the current saved revision and inspected its preserved original quote and candidate text.

![Saved synthetic builder journal](posts-v1-editor.png)

![Synthetic stale-revision conflict with retained local edit](posts-v1-conflict.png)

## Remaining limitations

- This verifies the approved session-scoped durable workflow, not live AI writing quality or complete POSTS product readiness. Starting text is a local excerpt or an existing candidate; new AI generation is outside this milestone.
- Connected Git/Codex drafting and its separate authorization remain excluded. BUILD/Codex ingestion was not modified.
- Revision counters prevent lost updates; historical edited versions, cross-session synthesis, post-body search and automatic publishing are not implemented.
- Unsaved edits exist only on the current page. Save before internal navigation; refresh/close warns while dirty or pending. Deliberate Reopen replaces local edits, so copy anything needed before reopening.
- Source provenance does not establish that every statement in an edited/generated draft is supported. Review claims before manual publication. ACC's weighted X rule is not a guarantee of exact platform counting behavior in every case.
- Original ACC V0 and Brain Dump V2 source checkouts, production databases, credentials and private journals were not accessed or modified for implementation/testing. No provider calls, commits, pushes or merges were performed.

Next action: review this uncommitted POSTS diff and its synthetic acceptance evidence before considering integration with the other workstreams.
