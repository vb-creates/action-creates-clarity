# Your Writing Voice — Phase 1 verification

> The founder requested a UI correction after this initial review. The corrected product interface and latest targeted evidence are in [the UI correction report](posts-phase1-ui-correction.md). The original UI description and screenshot below are historical.

Date: October 21, 2026 (Asia/Calcutta).
Scope: bounded local implementation on `codex/acc-posts-phase4b-integration`, based on `f066bbc8961a936ebc728a3068374937ad1fe1b8`.
Result: targeted offline implementation checks pass. Founder review and real-AI writing quality acceptance are pending. No commit was made.

## Implemented

- A separate `src/writing_generation.py` service with strict requests and a typed source adapter boundary. Phase 1 accepts only an explicitly selected exact span of local daily-session raw text or an answered user clarification, at most 12,000 Unicode characters. Brain Dump V2, assistant messages, connected sources and candidates are not accepted as user source types.
- Separate unchecked authorization and optional explicit writing guidance (2,000 characters maximum). Selection/guidance changes clear permission. The provider payload contains only the selected source descriptor/quote/hash and guidance; it never calls the broad daily, conversation, memory or connected context builders.
- An independently bounded OpenAI structured-output request (2,400 output tokens; no provider calls were made for this implementation). The prompt requests 3–5 different first-person, source-supported posts or an honest insufficient-material result. No writing samples, learned profile or implicit edit learning are implemented.
- Local validation of exact fields, 3–5 count, nonempty supported text, weighted X limits, exact quote membership within the selected span, distinct angle labels and identical/near-identical text. These are structural/lexical safeguards, not proof of semantic fidelity.
- Atomic creation of original candidates and separate revision-1 X writing drafts. Each retains its source, original candidate text, generation mode and rationale. Existing save/reopen/duplicate/copy/stale-revision behavior is reused.
- Durable request IDs, payload hashes and pending/result records. Same-ID retries never call the provider again. Changed payloads using an existing ID return 409. Double-clicks are guarded; browser retry IDs persist per selection/guidance fingerprint across reloads and intervening batches. An explicit separate attempt clears only the matching retry identity and requires permission again.
- Additive `writing_generation_batches` and `writing_generation_items` tables plus immutable batch authorization/source metadata. BUILD continues to own schema version 9; no BUILD schema, authorization revision, checkpoint or ingestion code was changed.
- Dedicated batch candidates are excluded from the legacy daily candidate list. The bundled processor's source/schema/prompt remain unchanged and its result still exposes exactly its three candidates.
- Export includes `writing_generations`, including authorized source snapshots, guidance, provider/model/prompt version, status and draft links. Existing session `writing_drafts` export remains.
- Failure/unavailable/insufficient states produce no substitute excerpts. Mock-provider output is server-injected only, persists as offline-mode candidates, and visibly says it is scripted and NOT AI-written.

## Focused automated evidence

Final commands:

| Command | Result |
| --- | --- |
| `python -B tools/rehearsal_tests.py test_writing_generation test_posts test_rehearsal_integration` | **37 passed**, no failures/skips: 14 new generation tests, 15 existing POSTS tests, 8 integration tests (including one new generation/Phase 4B upgrade/authorization test). |
| `node --test tests/test_short_posts.js tests/test_posts.js` | **31 passed**, no failures/skips: 10 new generation controller tests and all 21 existing POSTS tests, including the four actual-router delayed-success/failure/late-input regressions. |
| `node --check src/static/app.js`, `src/static/posts.js`, `src/static/short-posts.js` | Passed. |
| Affected Python AST parsing | Passed; final Python modules also imported successfully in the focused suite. |
| `git diff --check` plus explicit new-text whitespace/final-newline checks | Passed. |

New coverage includes permission/source boundaries; provider payload minimization; AI versus mock provenance independent of session mode; 3 and 5 accepted posts; insufficient material; forged quotes and malformed/overlong/repetitive output; concurrent same-ID requests; failed/offline requests without fallback; atomic rollback; source/guidance conflict detection; exact editing, duplication, export and reinitialization; interrupted pending requests without automatic retry; strict HTTP JSON and Origin checks; legacy daily three-candidate separation; persistent browser request identity and permission reset.

Existing integration regressions include populated-version-9 checkpoint/evidence/authorization preservation and legacy provenance repair. They use fictional temporary fixtures under the offline guard; no real connected source or journal is ingested. The new cross-feature regression verifies that installing generation tables and creating a batch leave retained BUILD records and old writing exactly intact, and that BUILD permission does not satisfy writing permission.

The first targeted run had 35 Python/29 JavaScript passes. Additional focused regressions and refinements brought the final totals above. Unrelated application suites were not run.

## Browser and process evidence

Only `tools/preview_short_posts.py` was launched. It skips dotenv, blanks provider settings, denies external sockets/DNS, restricts SQLite to this worktree's disposable fixture area, patches provider/discovery/ingestion functions to denial, disables startup/project-open ingestion and rejects connected authorization/processing routes. It has no live-provider option.

Browser verification used the actual integrated source selection form, permission control, generation route, editor and router:

1. Initial page load showed unchecked permission and a disabled Generate button; no generation POST occurred.
2. An explicitly authorized synthetic three-idea source produced three clearly marked mock drafts.
3. Retrying the same batch returned the same saved draft IDs.
4. One draft was edited with leading spaces, a newline and emoji, saved at revision 2, and reopened exactly after browser refresh.
5. Duplicate opened an independent revision-1 copy through the actual router. Copy reported success; provenance retained the original quote, original candidate, NOT-AI rationale and parent revision 2.
6. A separately authorized second request with different guidance created another intentional batch; the saved-writing list updated immediately.
7. A one-idea selection returned an honest insufficient-material message and created no drafts.
8. Application-process restart retained both completed batches, the insufficient attempt, seven drafts (six generated originals plus one independent copy), edited text and generation/source metadata. Read-only API/export and browser refresh reopened the records without generation.
9. The final preview was reloaded after the daily-list query refinement so the handoff serves the tested final application code.

Disposable preview session: `13f2aa045393491bb4ff3f24178fb1ea`.
Local URL: `http://127.0.0.1:64779/#posts/session/short-posts-demo`.
Final preview PID: `13668`.
Database: `.test-tmp/short-posts-preview-13f2aa045393491bb4ff3f24178fb1ea/preview.sqlite3`.
The complete SQLite logical dump SHA-256 stayed `a1ef7eff5d3167a8c2b6cad3adf30ab4a4589c631cd17b10ccb78d8245aaf994` across restart, with the same exact file identifiers. No database was reset, deleted or replaced.

The previous founder preview database was not queried or modified during this Phase 1 work; its process was not stopped or restarted. No real provider calls, production data, credentials, private journals or other worktree modifications were used.

![Mock-only short-post workspace and saved independent drafts](posts-phase1-preview.png)

## Limits and review gate

- Real-AI output has only been exercised through mocked responses. Authenticity, semantic distinctness, hallucination resistance and publication value require the separately approved founder-observed real-AI session.
- Quotation validation proves that a quote belongs to the selected source; it cannot prove every generated claim is entailed. Review before publishing.
- The mock preview deliberately copies supported source sentences. It ignores guidance stylistically and is workflow evidence only.
- A process interrupted after request admission leaves its durable batch pending. Reload/retry does not resend it; the UI identifies it as pending or interrupted. An explicit separate attempt is available with fresh permission. There is no automatic provider retry/recovery or background generation.
- Request IDs depend on browser storage for lost-response retry continuity. If browser storage is unavailable, the UI fails closed before generation. Clearing storage or intentionally preparing a separate attempt can create a new request.
- Writing samples, learned voice profiles, automatic learning, long-post generation, newsletters and direct Brain Dump V2 integration remain unimplemented.
- No publication, emailing, ingestion, launch or production readiness is claimed.

Next gate: founder reviews this local implementation/mock workflow. Real-AI quality testing requires separate explicit authorization. No commit before review.
