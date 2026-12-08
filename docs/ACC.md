# ACC — development baseline

Last verified on **23 November 2026 (IST), Journal recovery and autosave**. The Session 01 baseline below describes commit `8dced8c1b5ff918788c5675f8c9c77080ebc3afe`. The production build, all 155 suite tests, and the isolated Journal browser regression pass on the working branch.

## Product purpose

Action Creates Clarity is the founder's local workspace for turning daily observations into writing, finding relevant people on X, remembering conversations, and learning what helps the newsletter grow. The founder edits and sends posts, replies, and DMs manually. ACC prepares drafts, opens external links, records actions, and imports results; it does not publish to X automatically.

Evidence: [README](../README.md), [navigation](../components/sidebar.tsx), [Today](../app/page.tsx), [Content](../app/content/page.tsx), and [People](../app/people/page.tsx).

## Repository and verified checkout

| Item | Verified state |
| --- | --- |
| Repository | `vb-creates/action-creates-clarity` |
| Base branch | `cursor/acc-networking-v1-a281` |
| Live remote base | `8dced8c1b5ff918788c5675f8c9c77080ebc3afe` |
| Working branch | `codex/acc-stabilisation`, created from that exact fetched base |
| Initial local HEAD | `4ff64c033f6039ccd7e41fea59b9f8c59daaf7e7` |
| Initial local change | Three added `"peer": true` fields in `package-lock.json` |
| PR context | PR #1, supplied by the founder; no PR changes or merge performed |

The first inspection stopped at the unexpected lockfile change. After founder authorization, the change was inspected and preserved as both a full file and a Git patch before restoring the tracked lockfile and creating the branch. The flags concern `@types/react`, `react`, and `react-dom`: they are npm peer-dependency metadata, with no version, integrity, dependency-range, or application-code changes. Their origin was not established.

Remote verification used `git ls-remote --heads` and then an explicit fetch of the base ref. Sandboxed networking failed; the permitted network retry succeeded. This checkout is a linked Git worktree, with Git metadata outside the project directory; branch creation also required the filesystem permission mechanism. No security restriction was bypassed.

## Current architecture

- **Application:** Next.js App Router, React, and TypeScript. Pages and server actions live in `app/`; client interaction components live in `components/`; domain and integration code lives in `lib/`.
- **Runtime:** Node.js 22 or newer is required by `package.json` and `scripts/check-node.js`. SQLite uses Node's built-in `node:sqlite`, so the application requires the Node runtime rather than an Edge-only host.
- **Presentation:** Existing CSS in `app/globals.css` and locally installed font packages. This session made no design changes.
- **Server lifecycle:** `app/layout.tsx` is forced dynamic. It opens the database, starts People feed synchronization, requests the once-per-IST-day routine batch, and refreshes Notion notes when configured. Opening the application can therefore cause writes and external requests.
- **Storage:** Local SQLite plus ignored JSON/JSONL feeds, an outbox, and a separate Git synchronization checkout under `data/`.
- **External work:** The routine webhook requests research or writing. Results arrive later as GitHub issue bodies or local feed files; the HTTP acceptance is not the completed result.
- **Checks:** Node's test runner through `tsx`, with temporary databases, fake AI, stubbed fetches, and injected Git runners. The production build also checks TypeScript.

Evidence: [package scripts](../package.json), [runner](../scripts/run.js), [layout](../app/layout.tsx), [Next configuration](../next.config.ts), [database](../lib/db.ts), and [test helpers](../tests/helpers.ts).

Verified installed versions matched the lockfile for Next.js **15.5.29**, React/React DOM **19.3.1**, TypeScript **5.9.3**, and `@types/react` **19.3.0**. No dependency install or upgrade was performed. The test environment used Node **24.13.0**, npm **11.6.2**, and Python **3.14.2** for the database backup.

## Functionality by section

The following is implemented unless explicitly marked otherwise. Presence in source does not establish that an external account is configured or that a live service is healthy.

| Section / route | Source-verified functionality and boundary |
| --- | --- |
| Today `/` | Onboarding redirect, daily greeting and recap, typed/voice check-in UI, journey indicators, cadence actions, Today's focus, and memory chat. Uses saved logs and local state. |
| Onboarding `/onboarding`, `/welcome`, `/setup` | Existing direction/profile setup and handoff routes; Settings can replay onboarding. |
| Content Home `/content` | Current draft, saved posts, Compass, ideas, and profile checks. |
| Content Journal `?tab=journal` | Autosave to SQLite after typing, reopen saved entries, create separate entries, and extract ideas. Today's saved writing supplies Write sample context. |
| Content Study `?tab=study` | On the v2 review branch, Posts, Creators and Topics show stored examples from Dan Koe, Tim Denning and Alex Finn. Creator retrieval awaits deployed routine verification. Sync now still refreshes founder posts for other ACC workflows. |
| Content Write `?tab=write` | Study examples open separate editable outlines using the latest saved Journal entry today or a selected idea. The main draft, Compass fields, pattern picker, optional samples and manual X posting remain available. |
| Content Share `?tab=share` | Sent-post records with synchronization confirmation. No automatic publishing. |
| Content Measure `?tab=measure` | **Placeholder.** The page explicitly says measurement is not built yet. This is separate from the implemented Ledger. |
| Content Weekly `?tab=weekly` | Published posts, attention comparisons, recorded conversations, above/below-usual examples, saved learning choices, and next week's externally supplied theme. |
| Content Repurpose `?tab=repurpose` | Limited structure/outline handoff to Write. The current component fixes `kind` to `thread`; other format labels do not establish a working format selector or automatic copy generation. |
| Discover `/discover` | One saved/ranked conversation at a time, profile context, reply suggestions, manual X intents, and save/dismiss workflows. Direct X read support remains in the code. |
| Replies `/replies` | Reply inbox, original-post context, editable draft, manual reply intent, and handled/save actions. |
| Find `/find` | Import candidate JSON, fetch public post text from a link, edit reply angles, pick/skip people, and upload an engagement screenshot for OCR followed by confirmation. |
| People `/people` | Active `PeopleV2` interface: To reply, Waiting, Keep engaging, DM review, In conversation, Dormant, and Comments. Imports pool/replies/chats; records manual flow actions and skip/reply learning signals; supports Find 10 more and Refresh comments. |
| People detail and supporting routes | Person history, notes, cadence/DM review, all/discovered views, and reply log remain implemented alongside the newer main People flow. Older queue/deck components and APIs also remain in the repository. |
| Ledger `/ledger` | Tracked subscribe-link assets, effort and repeat/change/stop decisions, subscriber snapshots, UTM attribution, weekly subscriber rows, explicit Beehiiv refresh, and an identified historical baseline. Missing metrics can remain unknown. |
| Settings `/settings` | Notion allowlist/pasted knowledge, estimated X spend cap, newsletter settings, People imports, feed sync/status, link host, onboarding replay, and taste controls. |
| Handoffs `/handoff/[id]`, `/go` | Prepare a user-required step, open the external destination, and check available evidence when the user returns. |

Evidence: [Today](../app/page.tsx), [Content](../app/content/page.tsx), [content actions](../app/content/actions.ts), [Discover](../app/discover/page.tsx), [Replies](../app/replies/page.tsx), [Find](../app/find/page.tsx), [People page](../app/people/page.tsx), [PeopleV2](../components/people-v2.tsx), [People flow](../lib/people-flow.ts), [Ledger](../app/ledger/page.tsx), [Settings](../app/settings/page.tsx), and [handoffs](../lib/handoff.ts).

## Existing integrations and responsibilities

### Grok / external routines and People finder

ACC's code implements a provider-neutral routine webhook; the actual Grok routine definitions, deployment, prompts, and account configuration are external to this checkout and were not inspected. Preserve that existing external workflow and its contracts.

`lib/network5.ts` sends requests only on an application open or an explicit action:

| Trigger | Request |
| --- | --- |
| First open of the IST day | `{"kind":"network_batch","replies":true,"my_posts":true}` |
| People: Find 10 more | `{"kind":"network_batch"}` |
| Refresh comments | `{"kind":"comments"}` |
| Study: Sync now | `{"kind":"my_posts"}` |
| Study: Find outlier posts | Legacy contract `{"kind":"outliers"}`. Button paused until creator restrictions can be verified. |
| Legacy trending routine | Existing `{"kind":"trending"}` contract. The three-creator Study Topics view uses stored examples. |

The local day marker and in-flight setting suppress repeat daily/in-flight requests. People finder consumes full post text, numeric post IDs, profile context, and suggested replies; local selection excludes known/blocked/self accounts and requires usable post data. The routine is responsible for the external research and result production. These webhook requests have no scheduled timer in ACC; the separate Git synchronization loop does have a timer.

Evidence: [routine requests and feed readers](../lib/network5.ts), [selection and flow](../lib/people-flow.ts), [People actions](../app/people/board-actions.ts), and [network routine documentation](../scripts/network5/README.md).

### Write sample webhook

`lib/write-sample.ts` sends `kind: write_sample` with a random `request_id`, selected pattern/example, today's journal ID and up to 2,000 characters of journal text, Compass fields, pattern flow, and up to 1,500 characters of stored example text. New sample adds `again: true`.

Acceptance creates a pending request; the sample does not come from the webhook response. `GET /api/write-sample/status` reads a matching local/GitHub result. The client polls every 12 seconds for up to 180 seconds, with sent/writing/ready/failed/slow states. Results must match `request_id` before becoming a separate suggestion. The founder can append one to the editor. Legacy cache keys use pattern, example and journal ID. Study suggestions are scoped to the selected outline. Preserve this payload, correlation, cache, and manual retry behaviour.

Evidence: [sample service](../lib/write-sample.ts), [status route](../app/api/write-sample/status/route.ts), [polling component](../components/sample-live.tsx), [clock constants](../lib/sample-clock.ts), and [content routine contract](../scripts/content/README.md).

### GitHub issue feed

`lib/feed-issues.ts` reads open issues labeled `acc-feed` from this repository, using existing configured authentication or the existing Git credential helper internally. Credential values were not inspected or changed in this session.

Recognized issue titles are `acc-feed/` followed by:

- `network5_pool.json`, `vb_replies_sync.json`, `suggested_replies.json`, `my_post_comments.json`;
- `my_posts.json`, `outliers.json`, `trending.json`, `weekly_theme.json`;
- `write_sample.json`, retrieved separately while a sample is pending or through the fallback action.

Bodies are raw JSON. The issue reader rejects malformed JSON while retaining previous data, and compares `generated_at` before replacing an existing file. Suggestions have a same-day merge path. Most destinations are `data/import/feed/<filename>`; suggested replies use `data/suggested_replies.json`. These files are ignored by Git. Content and People ingest their relevant files into SQLite. Some readers also retain older `data/sync-repo/feed/` lookup paths; do not assume the issue feed has eliminated every older file source.

Evidence: [issue reader](../lib/feed-issues.ts), [content ingestion](../lib/content.ts), [network feed readers](../lib/network5.ts), [reply ingestion](../lib/vb-sync.ts), and [suggested replies](../lib/suggested-replies.ts).

### Other implemented integrations

| Integration | Responsibility / boundary | Evidence |
| --- | --- | --- |
| OpenAI-compatible AI endpoint | Check-in extraction, drafts, and memory chat; configurable endpoint/model with manual operation when unavailable. This adapter is distinct from the external routine. | [AI](../lib/ai.ts), [check-in](../lib/checkin.ts), [brain](../lib/brain.ts) |
| X read API / OAuth | Existing read-only discovery, mentions, user/profile/post context, OAuth handoff, and local estimated spend gating. Posting/replying uses user-opened intents. Code rejects write scopes at OAuth return. | [X guard](../lib/xguard.ts), [OAuth callback](../app/api/x/callback/route.ts), [discovery](../lib/discover.ts), [inbox](../lib/inbox.ts) |
| Public X post lookup | Public oEmbed followed by syndication lookup for pasted post text; separate from paid/authenticated reads. | [cadence actions](../app/cadence/actions.ts) |
| Notion | Allowlisted knowledge is cached locally and refreshed at most daily unless forced; pasted pages work without live access. Existing calendar code separately reads/writes publishing calendar rows and falls back to local post slots. | [knowledge](../lib/knowledge.ts), [posts/calendar](../lib/posts.ts), [existing posts page](../app/posts/page.tsx) |
| Beehiiv | Read subscription data for Ledger snapshots and attribution; health route returns aggregate status rather than subscriber emails or credentials. | [Beehiiv](../lib/beehiiv.ts), [growth](../lib/growth.ts), [health route](../app/api/beehiiv/health/route.ts) |
| Local OCR | Tesseract reads screenshot text with bundled English language data; the founder confirms extracted fields. | [OCR](../lib/ocr.ts), [confirmation page](../app/find/confirm/[id]/page.tsx) |

Live integration health was not tested, no routines were manually triggered, and credentials were not opened, requested, or modified. The baseline checks do not establish successful live delivery.

## Database and synchronization architecture

### SQLite

`getDb()` uses `ACC_DB_PATH` when set, otherwise `data/acc.sqlite`, and caches the connection globally for the current database path. `openDatabase()` enables foreign keys, a 3,000 ms busy timeout, WAL for disk databases, and inline migrations. There is no separate migration framework in this baseline.

Tables cover profile/settings, daily logs/chat/knowledge, post slots/voice edits, conversations/inbox/people/interactions, candidates/cadence/exchanges/drafts/handoffs, tap events, newer People flow/history/chats, seen reply-sync records, taste signals, DM memory/ratings/reminders, network picks/actions/requests/comments, growth assets/snapshots/subscribers, and the Content journal/ideas/posts/outliers/Compass/draft/weekly/trends/outlines/sends/samples/request cache. The backed-up live database had **60 tables**.

Database opening includes guarded one-time transformations in `lib/people-reset.ts`, notably resetting historical cadence state and removing founder self-records. The backup contains `people_v2_reset_2026_11_22=done` and `vb_self_purge_2026_11_22=done`. This session did not invoke the application's database opener against live data. Future migration work must preserve existing user records and inspect these guards before changing them.

Evidence: [schema/opening/migrations](../lib/db.ts), [Content schema](../lib/content.ts), [reset guards](../lib/people-reset.ts), and [SQL helpers](../lib/sql.ts).

### Two synchronization channels

1. **Issue-based routine results:** GitHub `acc-feed` issues become ignored local JSON files, then are ingested by domain code. Morning reply imports are deduplicated in local state. This is the active routine result contract.
2. **Existing `acc-sync` branch:** A separate checkout in `data/sync-repo` pulls `feed/reply_guy_contacts.json`, with `data/import/feed/reply_guy_contacts.json` as fallback. Imports match stable X IDs where available and normalized handles otherwise; local action/used-draft state has dedicated preservation logic. Local actions append to `data/sync-outbox.jsonl`, then are committed as event JSONL files under `sync/events/` on `acc-sync`. Successful pushes remove the pushed snapshot from the outbox; failures retain it and retry/rebase. This data synchronization branch is distinct from the application base and development branches.

The existing server sync starts on boot and pulls every 10 minutes. Development also watches the local feed directory. An older `PeopleScreen` component implements five-minute/focus polling through `/api/feed/poll`, but the current `/people` page renders `PeopleV2`, which does not wire that polling effect. Current People includes a manual Check for results link. The README's general claim of five-minute People polling should therefore not be read as verified behaviour of the current main People screen.

Undo preserves event history: it drops an unpushed event from the outbox or appends a compensating undo for an already pushed event. Readers filter undone events. `NODE_ENV=test`/`VITEST` protections refuse real sync writes and real Git runner operations. `ACC_SYNC=off` disables the normal sync loop for a process.

Evidence: [Git synchronization](../lib/acc-sync.ts), [feed startup/watcher](../lib/sync-feed.ts), [People import](../lib/import-people.ts), [feed merge](../lib/feed-merge.ts), [tap undo](../lib/taps.ts), [older polling component](../components/people-screen.tsx), [current People component](../components/people-v2.tsx), and [poll route](../app/api/feed/poll/route.ts).

### Session 01 backup and local preservation

The durable backup is **outside the Git checkout**, at:

`C:\Users\Vaibhav\ACC-backups\session01-20261122T134643Z-d920595e\acc-session01.sqlite`

- Method: Python `sqlite3.Connection.backup`, using SQLite's online backup API with the source opened `mode=ro`; committed WAL content is included consistently. No raw copy of the live SQLite/WAL files was used.
- Size: **5,529,600 bytes**.
- `PRAGMA integrity_check`: **ok**.
- `PRAGMA foreign_key_check`: **0 rows**.
- SHA-256: `d62f06f09586e09320d9eace6f529a4bcff613efcce4ab2a201124e9df55d878`.
- A restore drill was not performed against the live database.

The same external directory contains `package-lock.local.json`, `package-lock.local.patch`, `manifest.json`, `database-backup.json`, and test/build logs. Every external copy was verified against its source SHA-256. The preserved lockfile SHA-256 is `52061b33a37a6881ca695f9bb69ae259b013b417784395de7858f27987dc3e96`.

An additional Git-ignored session folder under `data/session-backups/session01-20261122T134643Z-d920595e/` holds the initial copies, check logs, an isolated build source tree, and the test-generated OCR cache. The cache was verified to equal the decompressed tracked language asset before being moved there. No backup or session artifact is staged or tracked. `.gitignore` was not changed.

## Development rules

1. Never push application changes directly to `cursor/acc-networking-v1-a281` or `main`.
2. Use the separate `codex/acc-stabilisation` branch for this work. Verify its starting base before development.
3. Never expose, modify, or request credentials; never print environment secrets or database credential values.
4. Preserve Grok routines, People finder, Write sample webhook, GitHub feeds, and existing integration contracts.
5. Preserve user data. Take a SQLite-consistent backup before data-affecting work; do not copy a live database file alone while WAL is active.
6. No interface redesign or new features without founder approval.
7. Update `docs/ACC.md` at the end of every development session, including evidence, checks, unresolved issues, and next work.
8. The founder alone approves merges. Do not merge or enable automatic merging.
9. Session 01 establishes the baseline only: no application bug fixes or behaviour changes.
10. Stop and report unexpected local changes or conflicts before switching branches. Preserve approved local changes separately before restoring them.
11. Use the permission mechanism for restricted network/filesystem actions; stop if remote verification remains blocked.

No `AGENTS.md` was found in the checked ancestor locations, the project file scan, or the verified base's tracked tree. Existing documentation reviewed: `README.md`, `docs/feed-fields.md`, `scripts/network5/README.md`, and `scripts/content/README.md`. Source takes precedence when these descriptions differ from the implemented path.

## Verified test and build baseline

| Check | Result |
| --- | --- |
| `npm test` at verified base | **PASS: 152 tests, 152 passed; 0 failed, skipped, cancelled, or todo; exit 0.** Reported runner duration: 16,365 ms. |
| Dependency version comparison | Installed versions matched lockfile for the five packages listed above; no reinstall performed. |
| `npm run build` in isolated source copy, sandboxed | Filesystem failure: `EPERM` creating a `.next/static/chunks/app/api/beehiiv` directory. Not treated as an application compile diagnosis. |
| Same build with filesystem permission | **FAIL: exit 1.** Optimized compilation succeeded, then TypeScript validation failed at `app/api/beehiiv/health/route.ts:4:38`: `Type 'ProcessEnv' has no properties in common with type 'BeehiivEnv'.` |
| Database backup integrity | **PASS:** integrity `ok`; no foreign-key violations. |

Tests used the existing runner and temporary test databases; an additional `ACC_DB_PATH` pointed to an isolated safety path. The build copy contained hash-verified tracked source, excluded local environment files and `data/`, and reused installed dependencies through a directory junction. Only the build process used `ACC_SYNC=off`, an isolated `ACC_DB_PATH`, and disabled Next telemetry. These process settings did not change saved configuration or the running application's process.

The isolated build was used to avoid overwriting the running application's `.next` directory. It emitted a multiple-lockfile/root-inference warning because the copy sits under the checkout. This is a limitation of that verification layout, not evidence that the ordinary app emits the same warning. The first encountered TypeScript error prevents verification of later build stages; additional errors may remain. No type checks were disabled and no source was patched.

## Known limitations and unresolved issues

- **Production build fails** at the Beehiiv health route's environment type boundary described above. Passing tests do not establish a deployable production build.
- **Content Measure is planned, not implemented.** Ledger functionality must not be conflated with that placeholder.
- **Repurpose is limited:** thread structure handoff exists; the current UI does not implement a selectable, fully generated multi-format workflow.
- **Routine execution is external:** source verifies the request/result contracts, not deployed Grok routine configuration, actual delivery, freshness, or live account health.
- **Documentation drift:** the older network routine README omits some newer issue titles and the morning `my_posts` flag. Its wording about not reading `acc-sync` for routine results coexists with retained legacy feed lookup paths in code. Follow current code/contracts when maintaining integrations.
- **Polling differs between old and current People screens:** five-minute/focus polling is present in an older component, not wired into the active `PeopleV2` route.
- **HTTP status handling merits review:** `postRoutine()` awaits fetch but does not inspect `response.ok` before reporting success; the Write sample service does inspect it. This is a source observation, not a live failure reproduced during this session.
- **Feed assumptions merit review:** the issue query requests one page of 20 open matching issues; replacement relies on valid `generated_at`. No pagination loop exists there. The weekly-theme example in existing routine documentation omits that timestamp. Actual external payload compliance was not checked.
- **Data migration sensitivity:** database opening includes guarded one-time changes to People/cadence state. The inspected backup marks them completed; they must be considered before future migrations or restoring older databases.
- **Sample cache sensitivity:** the key is pattern/example/journal ID, not a hash of journal contents or Compass. Cache invalidation after editing existing context has not been changed or independently validated here.
- **Local assumptions:** writable filesystem, Node SQLite, a server process for timed Git pulls, Git for synchronization, and locally estimated X costs. Those estimates do not verify actual provider billing.
- **Verification scope:** no browser walkthrough, live integration exercise, full dependency reinstall, PR review, or live restore was performed. No known application issue was fixed in Session 01.

## Session history

### Session 01 — 22 November 2026 — development takeover / baseline

- Inspected branch, HEAD, worktree status, existing documentation, source, and instruction-file presence.
- Stopped at the unexpected lockfile modification and initial stale local HEAD; founder then authorized inspection, preservation, and continuation.
- Verified and fetched remote base `8dced8c1b5ff918788c5675f8c9c77080ebc3afe` through permitted network access.
- Preserved the exact local lockfile and patch, restored the tracked version, and created `codex/acc-stabilisation` from that base.
- Backed up SQLite using the online backup API, checked integrity, and placed verified copies outside the Git checkout.
- Ran all 152 tests successfully. Ran the isolated production build; recorded the TypeScript blocker after a permitted retry resolved the initial filesystem failure.
- Preserved the test-generated OCR cache after verifying its content. Created this development document as the only reviewable project-file addition.
- No application functionality, credentials, integration definitions, or user records were edited. No commit, push, PR mutation, or merge was performed by this session.

### Session 02 — Beehiiv production build fix

The health route passes `process.env` to `beehiivHealth`. The original `BeehiivEnv` contained two optional named fields. Node's `ProcessEnv` permits environment keys through a string index signature, but declares neither Beehiiv field explicitly. TypeScript therefore rejected the call because the types had no declared property in common.

In `lib/beehiiv.ts`, the shared type now accepts `NodeJS.ProcessEnv` alongside the existing named fields. This change is erased at compile time. The route, configuration lookup, API calls and return values use their existing runtime code.

On `codex/acc-stabilisation`, the full `npm test` run passed all 152 tests in 12.842 seconds (exit 0, zero failures, skips, cancellations or todos). The first isolated run lacked the tracked People import fixture. Restoring that fixture in the test copy allowed the existing suite to run in full.

The isolated `npm run build` compiled in 6.9 seconds and advanced past the Beehiiv error. Type validation then stopped at `app/ledger/page.tsx:21:14` (exit 1). Ledger supplies `message` to `Flash`, which declares `ok` and `error`. The founder requested that subsequent issues be reported separately.

### Session 03 — Ledger success message

On `codex/acc-stabilisation`, Ledger now passes its existing success text to `Flash` as `ok={saved}`. The component displays the original asset, decision, or Beehiiv snapshot confirmation and gives errors precedence.

In the isolated source copy, `npm test` passed all 152 tests with zero failures or skips (exit 0). `npm run build` compiled in 10.7 seconds and passed the Ledger call during type checking. It then exited 1 at `lib/cadence.ts:391:7` because the inferred values of `queue` exclude `"sell_due"` at that comparison. Work stopped at this separate error.

### Session 04 — production build passes

The full TypeScript project includes application and test sources. The working branch now passes strict type validation and the full Next.js production build.

| Files changed this session | Reason |
| --- | --- |
| `lib/cadence.ts`, `lib/local-queue.ts` | Removed unreachable comparisons against `sell_due` and `followup_due`, respectively. The latter queue already returns earlier. |
| `lib/content.ts` | Used the native SQLite statement result types for the two selects whose returned IDs are rebound into updates. The queries and bound values are identical. |
| `lib/vb-sync.ts` | Declared the optional reply-target user ID already read from the feed. |
| `lib/network5.ts`, `lib/write-sample.ts`, `lib/feed-issues.ts`, `lib/taste.ts` | Allowed partial environment maps for injected configuration. Feed compaction also accepts the existing generation timestamp. |
| `tsconfig.json` | Enabled type inference from imported JavaScript modules. Excluded the local session backup directory containing a duplicate build tree from project discovery. |
| `tests/acc-sync.test.ts`, `tests/content.test.ts` | Typed the test's mutable environment view and removed full-process environment casts from configuration fixtures. |
| `tests/dm-card.test.ts`, `tests/import-people.test.ts` | Checked that the profile and imported IDs exist and supplied a numeric ID for the selected active person. |
| `tests/local-queue.test.ts`, `tests/taps.test.ts`, `tests/to-reply.test.ts`, `tests/undo.test.ts` | Accounted for optional rows in SQLite test lookups. The local queue fixture also declares its exchange element shape. |
| `tests/network5.test.ts`, `tests/taste.test.ts` | Asserted the expected pool result before reading it. The taste test checks that the optional score contribution exists. |
| `tests/people-buttons.test.ts`, `tests/people-v2.test.ts` | Supplied the required timeline and aligned chat fixtures with the ingestion input type. |
| `docs/ACC.md` | Recorded these changes and updated the current build status. |

Verification on `codex/acc-stabilisation`: the workspace TypeScript check exited 0. In the isolated source copy, `npm test` passed 152/152 in 11.149 seconds with zero failures, skips or cancellations. `npm run build` completed compilation, type checking, page generation and production output with exit 0. Next.js emitted its workspace-root warning for the nested verification copy. The earlier Ledger and Beehiiv edits remain part of the verified working tree.

### Review preparation — 23 November 2026

Review against `8dced8c1` found a weaker test precondition in the multi-person queue replay. A missing fixture person previously failed immediately. The optional row lookup now yields an invalid ID, and the loop ignores the unsuccessful tap result. Its final assertions check aggregate counts and specific handles rather than each replayed action. Publication stopped before staging. Restore an explicit row-existence assertion for required fixture IDs and rerun verification before publication.

### Fixture assertion repair — 23 November 2026

The queue replay now checks that each fixture person exists before reading the ID and that each tap succeeds before continuing. Failures identify the affected handle. The original queue counts, handle checks and draft exclusions are preserved. Required person lookups in the other local queue, tap, undo and To reply tests use the same test helper. The People import test also asserts the presence of its active cadence fixture and its numeric person ID.

Review of the changed tests against `8dced8c1` found no remaining weakened assertions. An empty in-memory database confirmed the missing-person assertion names the handle. In the isolated source copy, all 152 tests passed in 13.213 seconds with zero failures or skips, and the complete production build exited 0. Only tests and this document changed during the repair.

### Journal incident and repair — 23 November 2026

**Recovery outcome.** The reported opening phrase was absent from text values in all 60 tables in the active database and all 60 in the November 22 backup. Both had zero Journal rows. The ACC workspace and local backup file search also returned no match. Chrome session contents were not inspected. Before reloading, the founder can check other open ACC tabs or go Back from Write in the original tab and immediately copy any text that reappears into a local text file. Recovery from browser history is unverified.

**Cause.** The old Journal textarea held edits in the DOM. Only submitting the form ran the SQLite save action. Switching tabs discarded unsubmitted edits. The header displayed a static autosave claim. New entry also redirected to the preceding entry after creating a blank row.

**Repair.** Journal uses a 350 ms typing debounce, a serialized writer and a SQLite transaction over the existing content_journal schema. Each new entry uses a stable draft key so retrying a lost response finds the original row. Updates check the previously acknowledged text. Conflicting edits stay available to save separately. The editor records a pending snapshot in tab storage when available, flushes on navigation, and displays Saved after the SQLite response. Past entries support reading and continued editing. New entry creates its own row. Write continues using its existing lookup for today's most recently updated nonempty entry. A read-only-source SQLite online backup passed integrity checking before implementation (ignored file data/session-backups/journal-before-20261123-044620.sqlite).

**Verification.** All 155 suite tests passed, including three new Journal persistence and concurrency cases. The complete production build exited 0. A separate disposable Chrome profile exercised the production app on loopback with a temporary SQLite database, covering typing, immediate navigation from Journal to Write and back, reload, new entries, past-entry editing, a simulated failed save followed by retry, and stopping and restarting the ACC process. For reproduction, run tests/journal-browser.mjs with Node and a Chrome/Edge executable path from an isolated production build with no local environment files or live database. Live integrations were not exercised.

**Change scope.** Journal changes are in app/api/journal/route.ts, app/content/actions.ts, app/content/page.tsx, components/journal-pad.tsx, lib/journal-store.ts, lib/journal-writer.ts, tests/journal.test.ts, tests/journal-browser.mjs, package.json and this document. Separately, the earlier queue regression in tests/local-queue.test.ts now reads the failure message only after narrowing the unsuccessful tap result. Its failure expectation is preserved. No commit was made.

### Founder acceptance and draft review — 23 November 2026

The founder confirmed that a Journal entry survived autosave, navigation, reload and an ACC restart on the local development server. Review preparation verified the application and test files against the isolated production build and test run. The build fixes and Journal work are grouped into separate commits for review.

### Original Session 01 recommendation

After founder approval, perform a narrowly scoped production-build stabilization session: diagnose the `ProcessEnv`/`BeehiivEnv` type incompatibility, inspect any subsequent TypeScript errors, and propose the smallest compatible changes that preserve existing integration behaviour. Re-run the full existing test suite and production build, update this document, and leave merging to the founder. Review the other source-observed concerns separately before expanding scope.

Session 01 ends awaiting founder approval; no fixes or merges are authorized by this recommendation itself.

### Study to Write v2 review branch, 23 November 2026

Started at `ec183d76` on `codex/study-write-v2`. A fresh SQLite online backup passed `PRAGMA integrity_check` before the additive schema work. The verified backup contained zero outlier or trending rows from the three target accounts. Existing creator library records and the main Write draft are retained. The founder database was not used for testing.

Study imports feed records only when their handle and X status URL agree with the configured creator. This validates the local record's identity fields; the upstream producer remains responsible for authenticity. Study has its own index outside the legacy 3x filter. The default sort prioritizes complete material and supported observations, then recency and reach. The original metric sorts and card renderer remain. Source observations, formats and outline prompts are stored in SQLite. The importer fingerprints incoming rows to reuse unchanged analyses. Text structure is derived locally from supplied annotations and observable features such as questions and numbered steps. The editor distinguishes writing prompts from observations about the creator.

An outline belongs to a specific example and material source. It opens with the founder's own saved text. Reopening the same choice returns existing edits. An Idea Bank selection opens its own outline. Explicit saves check the revision and retain competing submissions separately. Write keeps in-progress editor text in tab storage across navigation. New sample and Retry are explicit requests; responses are cached separately and can be reviewed and appended. Regeneration archives the previous cached text and attribution.

Creator retrieval remains blocked on access to the deployed Grok definition or a verified scoped response. The button is disabled to avoid running the legacy broad search. No paid searches, live webhook checks or deployment changes were made. The precise Grok handoff and compatible source fields are in `scripts/content/README.md`. Text can be studied directly. Complete thread and article analysis requires their supplied content, images require visual analysis beyond the caption, and video pacing requires timed media even when a transcript is available. The editor provides a format-specific starting outline when only partial material exists.

Verification used an isolated copy of the review branch, installed dependencies, temporary databases and fixture responses. All 160 tests passed with zero failures, cancellations or skips. The production build exited 0 and generated 13 of 13 pages. Next.js reported multiple lockfiles because the verification copy was nested under the checkout. A disposable Chrome profile passed the Journal autosave, navigation, reload and restart checks, followed by creator-only Study cards, exact example selection, Journal-prefilled Write, continued editing, unsaved main-draft recovery, reopening the same outline, and explicit append of a late suggestion. The reload check waits for the new browser document before inspecting its editor. No real creator retrieval or paid sample was invoked.

Next step for founder review is to verify the existing deployed outliers handler can restrict the source accounts and deliver a representative response with source evidence. The local Study currently displays an empty state until eligible examples arrive.

### Study feed v2 receiver and request tracking

On codex/study-write-v2 the explicit Find outlier posts action now sends a UUID and schema version 2. Check results reads GitHub without initiating a new search. The new receiver validates creator outcomes and evidence before committing versioned deliveries to SQLite, protects richer records on sparse updates, and correlates requested, imported, empty, partial and failed states. Historical unversioned data and user drafts retain their existing storage. A fresh SQLite online backup passed integrity checking before this work. No production migration or paid retrieval was exercised during verification. The earlier disabled-button notes describe the preceding development stage.
Verification in an isolated source copy: npm test passed all 162 tests with zero failures or skips. npm run build exited 0 and generated all 13 static pages. Mocked webhook and GitHub deliveries exercised UUID correlation, invalid deliveries, sparse refreshes, replay, pagination, failure states and retention of edited writing. The producer still needs a founder-approved live test.

### Research-informed Study to Write outlines

Read the founder-supplied 12-page ACC Content Strategy report covering Dan Koe, Tim Denning and Alex Finn. Pages 1–5 and the evidence table describe arguments developed through reasons and sections, personal stories and numbered actions, and demonstrations with practical recaps. Pages 5–7 and 11–12 distinguish reusable structure, founder evidence and suggested scenes. The sample scripts in the report were never imported into Study or used as founder facts.

New outlines use the clicked example's stored steps and visible source material. Research-based suggestions require a matching cue in that example. Short posts, long posts, threads, articles, image captions and video scripts have distinct writing sections. Visible numbered points can produce corresponding article sections or thread reply slots. Video outlines offer spoken prompts and proposed scenes and carry the evidence limitations into the editable text.

Prefill searches all saved Journal entries and Idea Bank items locally using overlapping words in the example and founder material. It selects the strongest matching passage per source, respects an explicitly chosen idea, and falls back to today's Journal when no match is found. Up to three attributed source passages can enter an outline. This is lexical matching; paraphrases without shared terms may be missed. Unsupported personal claims and missing supporting material have verification prompts. Existing draft bodies are preserved on reopen.

The request/receiver integration from the preceding session remains in the local branch. Controlled live retrieval still requires separate approval and deployment of the Business Buddy handler. This research change adds no Grok calls or search schedule.
Final verification: all 164 tests passed with zero failures or skips in the disposable checkout. The production build passed type checking, generated all 13 static pages and exited 0. Tests covered example-specific research cues, past Journal and Idea Bank attribution, format scaffolds, partial source boundaries, edited drafts, request matching, GitHub pagination and failed webhook submissions. No live producer search was performed.

### 2026-11-23 · Original drafts from Study examples

Use this pattern opens a separate Write draft for the example and material selection. The first eligible click reserves a request in SQLite before submitting to the existing Write sample webhook. A repeat click or refresh reuses that draft, pending request or cached result. A failed attempt stays visible until an explicit retry. The shared feed accepts one pending writer at a time. On a slow request, Load sample checks for the result without a new generation. An explicit retry after timeout can incur another charge.

The writer brief includes the clicked example’s structure, available evidence and source limitations. ACC requests a short post for an example whose original format is unknown. ACC ranks passages across the full saved Journal and Idea Bank, without a date cutoff. An explicitly chosen idea takes precedence. Up to three founder sources and up to three supporting Notion passages enter the brief. Matching uses shared words and can miss paraphrases. A lack of relevant evidence prompts the founder to choose an idea or add material before spending a request. Reference notes support explanations. They do not establish that the founder personally did something or achieved a result.

Notion enrichment reads the existing allowlisted SQLite page cache. It excludes unsynced seed text and pages outside the current allowlist. It creates no second Notion integration or page archive. The existing sync reads the first 100 direct blocks per supported page and does not traverse nested blocks or database records. The inspected local ACC database contained zero synced, nonempty Notion page bodies. The founder can use Write’s existing Sync notes control when configured. No live Notion read was performed during development.

The matching GitHub response becomes editable in a pristine Study draft. When there are saved or unsaved edits, the response stays under Review sample and the founder chooses whether to append it. The result is cached separately from the saved draft, the main draft and revision checks. Attribution resolves the returned source IDs to the supplied Journal date, idea ID or Notion page title. ACC checks the request, format, source IDs and basic output structure. Factual accuracy and faithful attribution within the prose still require review.

Business Buddy needs to support the Study-specific branch of the existing Write handler before a live click. The request, format rules and GitHub response extension are in [the Write handler handoff](../scripts/content/README.md#write-handler-change-required-for-study-drafts). This is independent of the earlier outliers deployment. All writer and feed verification uses fixtures. A pre-change SQLite online backup passed its integrity check.

Verification on the development branch passed all 167 tests with zero failures or skips. The production build exited 0 and generated all 13 static pages. Standalone TypeScript validation also passed after the existing outliers request-ID test added an explicit string assertion before its UUID check. A separate headless Chrome run used a loopback mock writer, temporary SQLite database and disposable profile. It verified arrival in a clean editor, explicit saving, reuse after navigation and reload, recovery of the main editor’s unsaved text, and a late suggestion that required explicit acceptance beside newer writing. The harness now waits for clickable navigation after a server save. No live Grok generation or live Notion retrieval was tested.

### 2026-11-24 · Study → Write v2 release preparation

Reviewed the release against target commit ec183d76. A fresh SQLite online backup passed its integrity check. The isolated verification copy matched the application and test sources. All 167 tests passed with zero failures or skips, and the production build exited successfully with 13 static pages. Release preparation used disposable data and made no live generation request.


### 2026-11-24 · Hierarchical Notion knowledge sync

Settings → Notion shows the last sync result, the last successful run in UTC, and the number of eligible synced pages. The knowledge reader uses the existing token and allowlist. It follows cursors, owned child pages, nested blocks, and entries from each data source of a contained database. It excludes the Publishing Calendar and links or synced references pointing elsewhere. Each page retains its ID, parent, approved root, URL and source title. A successful scan removes departed pages from retrieval while retaining their cached records. A failed scan keeps the last successful snapshot.

Repeat scans check page edit times, including known child pages, and query database membership. Unchanged pages reuse cached body text. A changed page reloads its blocks. Rate limits use the server's retry delay up to three times. Legacy synced roots remain available before the first expanded sync.

Study → Write sends relevant passages with stable IDs, original URLs and evidence roles through the existing Business Buddy Write request. Founder voice and writing-method roots default to writing guidance. Other roots default to external knowledge. A database entry can explicitly classify itself with an **Evidence type** select property set to **Writing guidance**, **External knowledge**, or **Documented founder experience**. A draft may describe a founder experience only when the founder's own words support it. ACC rejects first-person drafts citing exclusively Notion reference material. That check catches unsupported attribution patterns; it cannot independently verify the truth of every model-generated sentence.
Verification used a separate worktree and disposable SQLite databases. All 168 tests and the production build passed. Live read-only Notion verification found three approved roots, 35 descendant pages including database entries, and three databases. The first pass made 66 requests including 55 block reads. The second made 11 requests and zero block reads. A local mock writer selected a descendant passage with its title, URL and evidence role. No live Business Buddy request was sent.

### Write editor repair after PR #12

Chrome reproduced the issue using a disposable copy of the 38-page Notion cache. Pattern selection opened the correct draft, but the editor started 3,742 pixels below the viewport. Multiple matched passages also rendered duplicate React keys for citations to the same page. Both rendering paths predated PR #12.

Write now focuses and scrolls to the mounted editor. Pattern selections link to the editor, including repeat selections. Each step lists each Notion source URL once while keeping individual passages selectable.

All 168 tests and the production build passed. In development Chrome the editor was visible and focused on entry and selection, with no duplicate-key warnings. The production Chrome test also verified draft editing, saving, reopening, unsaved recovery and late sample protection using a local mock writer.

### Study → Write v3.4 development verification

STUDY_WRITE_V defaults to 2. Setting it to 3 selects the new Study contract for verified full posts from a matched v2 outliers delivery. Unset the flag or set it to 2 to return to the original sender. Version-specific selections have separate draft IDs and browser recovery buffers. A pending result is matched using its stored request ID and protocol, independently of the current flag.

The compact request sends up to three ranked historical founder passages and approved Notion IDs with evidence roles. The packer measures the final UTF-8 JSON against 2,048 bytes. Matching v3 responses are stored by request ID. Accepted samples use locally resolved source labels and a collapsible explanation with the writer’s references. Matching rejections stop polling and offer a manual retry. ACC checks reference destinations, source membership and claim support roles. Independent factual verification of the writing still requires founder review.

Verification used disposable data and a loopback writer. All 175 tests and the production build passed. Development Chrome verified selecting a pattern, receiving an editable draft with its cited reference, and a matching rejection with an empty editor and cleared pending request. A mock request built from an isolated Journal snapshot measured 1,706 bytes. A direct comparison against the PR #14 sender produced the same default v2 bytes after substituting the same UUID. The live writer was not exercised.

V3 long text requires longpost_rule 2. New sample requests another insight and retains user edits. Learning references can link to Notion, and interpretation claims must cite eligible evidence.

### Study Write webhook transport investigation

Business Buddy reported two rejected deliveries on November 24, 2026, with missing request IDs and instructions and incomplete Notion material. The receiver retained no length or raw body. A local HTTP replay of the draft pending at 14:15:40 IST used an online SQLite backup and dummy credentials. Before the change, the initial send and retry measured 6,608 and 6,621 UTF-8 bytes. Both arrived intact on loopback. The first Notion text started at byte offset 2,149, instructions at 4,709 and request_id at 5,476. These are reconstructions from saved sources. The downstream truncation point and provider maximum remain unknown.

The Study sender now places the ID and complete format instructions first. It selects compact passages from the ranked founder and Notion sources, retains stable citations and evidence roles, and measures the entire serialized string before sending. Its provisional 2,048-byte budget is below the reconstructed first Notion passage offset. Oversize mandatory fields fail locally. Only sent sources are eligible for citation. HTTP rejection shows the status, an acknowledgement timeout retains the ID for late delivery, and a three-minute result timeout directs the founder to Load sample before considering a paid retry.

The repaired initial send and retry arrived intact at the local HTTP receiver at 1,979 and 1,992 bytes. Each carried two founder passages and one Notion passage. All 170 tests and the production build passed with disposable data. One approved Chrome generation sent 1,992 bytes and received HTTP 200. The GitHub delivery echoed the request ID. The editable draft matched all 427 returned characters, and its two attribution labels matched the cited Journal entries. One Notion passage was sent and went uncited. There was no retry.

### My-posts retrieval repair

The connector requests note_post. Long text comes from note_tweet.text in the returned bundle. Keeping the full bundle preserves author and media expansions. Use --note-post-kept only when the connector retained the field. Existing saved feeds and SQLite rows without a completeness marker remain unverified. A subsequent preview cannot replace verified full text. Week cards label previews and Write marks them when passing example text.
Verification on this separate worktree passed all 171 tests and the production build. The fixtures exercised the Windows CLI, full and preview text, author expansion, media-link removal and preservation of previously verified full text.

### Study → Write reliability and multi-format workspace · 26 November 2026

Live recovery matched request `8dec6baa-3ae3-4409-8723-5fe068695a13` to Tim Denning outline 7. A verified SQLite online backup preceded the repair. A subsequent read-only check found the delivered sample on outline 7, its predecessor in history and no pending request. All backed-up Journal entries, ideas, Study draft rows, knowledge pages and published post rows were still present. No second generation was needed.

The old reader could stop at the slow deadline before checking the delivery. The shared pending slot then continued blocking other outlines. Draft selection and cache lookup also trusted stored associations without checking the creator post, and the pattern sidebar used a clipped preview. The repair verifies the owning outline and request, reconciles matching deliveries on opening or polling, and retains late replies and sample history. Retry checks for an existing delivery first. An uncertain resend requires confirmation. New sample preserves the editor and carries previous-angle context with the negotiated protocol.

The v3 Study workspace opens without sending. It supports an explicit Generate action, the full searchable Idea Bank, original subjects, knowledge selection, exact instructions, format filtering and six editable output formats. The right panel distinguishes verified text, missing source material, observed moves and the writer's interpretation. Settings and protocol are included in draft identity. The controls extension is disabled by default. See [Business Buddy's request, response and evidence contract](study-write-controls.md) for required writer changes, output sections and the input budget.
Verification used disposable SQLite data and loopback writer responses. All 186 regression tests and the production build passed. Actual Chrome exercised two creator drafts and cached revisits, different ideas for one post, 352 saved ideas, pinned Journal/Notion sources, multiline instructions, duplicate clicks, rejected and late deliveries, cancellation and recovery by UUID, prior-sample history, explicit replacement, narrow/full-width reading, and persistence through an app restart. Chrome generated, edited and saved a short post, long post, article, thread, image brief and video script. The video-caption case used a restricted evidence basis. Live writing quality and Business Buddy's support for the extension still require a separately approved integration test.

### Finished image posts in Study → Write

New gated image-post requests ask the writer for a finished caption, text-card headline, body and optional footer. Write presents editable fields and renders the dark 4:5 card locally. The existing How this was written disclosure opens the available evidence and commentary without another generation. The same UUID matching, source restrictions, SQLite version checks and sample history apply to cards. Earlier Markdown briefs and pending requests keep their original protocol and draft IDs.

Business Buddy needs the single negotiated image-output branch documented in [the controls contract](study-write-controls.md). The v2 default and live configuration remain in place. Verification used disposable SQLite databases, actual Chrome and a loopback writer.

All 188 regression tests and the production build passed. Chrome verified one-click card generation, editable caption and card copy, 4:5 preview, optional explanation, save and restart, preserved history and recovery of a released variation without another writer request. The wider mocked Chrome workflow also passed for all six formats.

The finished-card editor includes a local 2160 × 2700 PNG download. Export uses the edited preview's line breaks and typography. Post on X uses the accompanying caption; attach the exported card manually.


### Writing Intelligence v1 · 26 November 2026

Editorial requests bind a draft to the selected Study revision, scope, ordered members and output format. ACC suggests scope and format, with manual overrides. Relevant Journal history and current entries compete for space alongside the selected idea and permitted knowledge. The packer reserves space for mandatory evidence and exact instructions before optional context. Confirmed resends of uncertain editorial requests use their original UUID and bytes. Delivery validation uses the stored request and protects existing edits.

Adaptive text cards use a local canvas for preview and PNG export. Generated settings and manual edits persist separately in the existing draft. The editor identifies overflow and supports resetting a saved design. The live capability is disabled by default. Business Buddy must confirm the exact ordered-member echo before activation. See [Writing Intelligence integration and activation](writing-intelligence-v1.md).

Verification passed all 194 regression tests and the production build. The four private positive and negative benchmark fixtures were checked locally. Actual Chrome exercised one loopback writer response, SQLite save and app restart, manual design editing and reset, overflow handling, PNG byte parity, thread subset identity and a root-to-article override. The approved 4:5 reference and the local export have closely matched margins and different line wrapping. Human editorial quality and live writer compatibility await founder review.

### Private Notion delivery for Writing Intelligence v1 · 27 November 2026

The opt-in Study writer prepares a private brief and a separate result page under the founder-approved transport parent. The authenticated webhook carries the UUID, two page IDs, byte count and SHA-256. The brief carries full scoped creator evidence, authorized Journal and Idea Bank text, approved synced Notion knowledge and eligible published posts. The writer retains its existing editorial responsibilities. ACC reads the recorded result page, checks the completion marker, validates the existing v3/C10 envelope and uses the existing editor, attribution and history.

The default route remains the existing writer. Turning off the new flag preserves recovery of in-flight private requests. The Business Buddy handoff includes the Markdown page format, duplicate handling, configuration and the single-generation acceptance procedure. [Private Notion Write contract](private-notion-write.md)

All 200 tests passed with disposable databases. The compatibility regressions exercise native Notion code blocks, literal Markdown fences with embedded backticks, multi-fence rejections, an HTTP error or lost acknowledgement, concurrent submissions and switching transports with a pending request. A private job stays active until its matching result arrives or the founder explicitly releases it. The production build passed. Mocked integration tests covered a full 97,218-byte historical Journal entry, combined knowledge, source restrictions, request association, incomplete and invalid deliveries, recovery with the flag off and preservation of manual edits. The existing Chrome regression exercised the fallback editor, manual card design, restart, PNG byte parity and scope selection. The deployed routine's private write and editorial quality still require the joint live trial.


### Recursive writing learning · 27 November 2026

ACC records explicit sample reviews and saved revisions locally. Later private writing briefs can carry relevant cross-draft corrections, decisions and previously explored or published arguments. X engagement is reported independently. Capture uses existing sample and edit history with a local event table. Business Buddy receives the new fields only after the private writer capability is explicitly enabled. [Business Buddy integration contract and activation](writing-learning.md)

The full suite passed all 202 tests and the production build passed. A mocked private Notion round trip verified scoped historical evidence, publication attribution, response validation and delivery to a different outline. A focused test also verified the positive approval before a later rejection superseded it. Chrome verified one-click rejection with no reason, approval and saving the correct generated version, with one mocked writer request. Live writer application awaits Business Buddy deployment and founder approval.


### Recursive learning and older Study outlines · 28 November 2026

With recursive learning enabled, Study checks the selected example’s editorial scope before dispatch. For a legacy example, it looks for the original v2 Study delivery in the local feed or the existing GitHub issue and its available edit history. Only a complete validated delivery matching the recorded request, timestamp and example can supply the missing scope. Recovery uses the existing importer and opens the corresponding editorial outline, preserving the earlier draft. When the evidence is unavailable, Write pauses and offers **Generate once without recursive learning**. A retry does not grant that approval.

Offline verification passed 33 focused tests and the TypeScript check. Mocked GitHub and Notion requests covered recovery, delivery of the learning brief, all three creators and six output formats, stale approval, repeat clicks and an older editorial resend. This session used disposable databases.

### Quotation attribution · 28 November 2026

PR #29 added the original URL to the authorized Notion reference. A replay of a private delivery showed that changing the quoted words or credited X handle could still pass. ACC now checks direct quotations against the passage supplied with the request and checks the credited handle against the linked X post. The writer uses the existing response fields. The recovered sample was verified in the running editor with its original wording and link.

### Content and People navigation

Onboarded users enter Content on the Journal tab. The primary navigation contains Content and People, with a Settings gear beside the ACC name. Content has four tabs: Journal, Study, Write and History. History searches saved outlines across creator, format, ID and text, shows eight at a time, and links to the original editor. Publishing history retains the waiting or confirmed state.

Existing bookmarks for Share and Measure open History. Home, Weekly and Repurpose remain available through their explicit Content tab URLs. Today remains at /today, including compatibility for its older query links. Other standalone pages remain directly accessible. This change uses existing records and requires no database migration.

### Daily article workflow · 29 November 2026

Journal can prepare one article project for the next morning: topic suggestions or his own topic, one question at a time, exact answers, and a batch prompt after every five answers. The next morning Journal selects that project by status and intended date. Write keeps Study drafts and adds collaborative drafting, revision as a new version, approval, and supporting copy. History lists the projects. The Business Buddy contract is [article-workflow.md](article-workflow.md). New tables are additive. `ARTICLE_WORKFLOW=1` is required before ACC sends one of the six jobs. `npx tsc --noEmit` was clean and the suite passed 225 tests, including the mocked article flow and educational projects. Live question and draft quality still need one founder-approved run after the handler is deployed.

### Active educational project in Content · 30 November 2026

Journal, Write and archived Home show the active project in the existing collapsible Educational Project section. Its summary shows the desired transformation and the number of linked articles marked posted. Synthesis is available around seven published articles and asset readiness review around fifteen. Reviews remain manual. The daily topic brief prioritizes the active project's transformation and leaves topic choice with the founder.

The archived Weekly view and Study → Write still use the historical weekly theme. GitHub feed syncing and validation of older writer references continue to support it. The Content banner was removed without a migration or a change to Business Buddy.

### First article topic suggestions · 30 November 2026

An initial topic request sent the educational project and recent posts with an empty knowledge list. ACC had searched using an empty topic before considering the project. Topic discovery now uses the linked or active project's direction when the session has no search terms, with the saved audience and reader struggle as a fallback. Explicit topics and refinements still take priority. ACC ranks relevant Journal passages across all dates and admits synced Notion passages from approved roots and their descendants. Writing guidance and untouched seed pages stay out of the topic evidence.

An offline replay of the original request selected three Journal entries, eight approved Notion pages and one Idea Bank entry alongside twelve published posts. The regression suite passed all 229 tests and the production build passed. Verification used disposable data without sending a writer request.

### Personal outliers and repurposing · 30 November 2026

Study has two views. **Other creators** is the existing Posts, Creators and Topics study. Its ratio is the views and usual supplied with that creator example. It does not re-age those posts with today's clock, and it does not rank personal posts. **My winners** ranks his own synced posts over 7, 14 or 30 days. Age is the capture time minus `created_at`. A post measured before it was 24 hours old is shown and not ranked, even if it is older now. A row with no capture time is flagged and left out of the median and the ranking. The capture time is the sync or fetch time stored with that metric snapshot, and it is never filled in with the current clock. Usual reach is the median impressions per hour of posts captured at 24 hours or older, and at least five such posts are required. Reach means impressions. He can mark any stored post worthwhile without it being above usual reach. Topic briefs keep the Journal and Notion knowledge set from the previous retrieval and trim resonant posts, explored arguments and feedback first. Those trims are listed on the brief.

Each personal post can start an article preparation linked to that post, request one rewrite through the existing private writer as `purpose: "post_rewrite"`, save a revisit date, or attach the current educational project. Due revisits appear in Study. Nothing is generated or posted unless he clicks, and a rewrite is never sent to X. Topic suggestions now also receive his chosen interests, resonant posts, explored arguments and recorded audience feedback. The routine change is [post_rewrite](article-workflow.md). Until that branch is deployed, the rewrite click fails closed.

### Unified shell preview - 30 November 2026

On the original ACC server, set `ACC_UNIFIED_SHELL=1` and restart to preview the v2-style frame. Unset the flag or set it to `0` and restart to restore the classic frame. Both modes use the same Content and People destinations, Settings gear, onboarding, bookmarks and database. At narrow widths the rail moves above the workspace. Existing People keyboard actions ignore text editors, form controls, composition and modified key combinations.

Offline verification passed all 250 regression tests and the production build. Chrome checked the flag in both modes, the onboarded landing page, Content tabs, a legacy History bookmark, Journal typing and autosave across navigation, and People and Settings. Layout checks used 1370 px and 360 px windows and a disposable database with mocked feeds.

### Stage 2 People preview

Set `ACC_UNIFIED_SHELL=1` and restart ACC to preview the dark People workspace. Set the switch to `0` or unset it and restart to return to the classic People interface and actions. Content retains its original layout, editors and actions, with a local search launcher when the switch is on. Educational project presentation stays in the dedicated Content work.

Queue reads explicit ACC working states. Relationships shows the v2 table, pipeline and details with original person IDs. Discover filters the cached feed by its three pillars, age, existing relationships and stored skip and block decisions. People page requests use a read-only SQLite connection and skip discovery and feed ingestion on opening the view.

Insights reports explicit reply and DM activity separately from recorded relationship outcomes and provider subscriber records. Subscriber attribution and unsupported conversion rates are left uncalculated. The screenshot gallery uses fictional data.

All 253 tests and the production build passed. Chrome on disposable data verified all six People views, local search from both sections, keyboard isolation, compatibility links, the classic switch and narrow windows. Browsing People sent zero POST requests and left the database and WAL unchanged.

### Unified dark theme and People actions

The unified switch styles Content, People, Settings and search using the same ACC v2 tokens and frame. The server applies the theme on the first render, including the background and native controls. Study and article editors retain their existing workflow. The classic switch still restores the original interface.

People can add one eligible cached discovery, record one of the existing skip preferences, review follow-ups, confirm an outgoing reply, record an incoming reply and mark a DM conversation as started. Opening X keeps sending under the user's control. Historical contacts remain outside the working queue.

Discovery uses the existing Business Buddy webhook and GitHub feed. When the unified interface is active, request the daily batch from Discover and use Check for results to retrieve its cached delivery. The pause and one request per IST day apply. A failed or unconfirmed attempt stays reserved for that day to avoid a duplicate charge. The classic daily behavior is available through the switch.

All 256 tests and the production build passed. Chrome verified the dark theme on the first HTML response, navigation through Content and People, the classic switch, local search and narrow windows. With mocked integrations, Chrome accepted one cached candidate, dispatched one discovery request across repeated clicks, checked for results and confirmed outbound and inbound replies in the disposable database.

### Unified People delivery verification

Check for results is available in Discover and the Daily Queue. It reads the existing GitHub issues for discoveries, suggestions and reply activity, including later result pages. It uses the existing acc-sync pull and DM importer for conversations, then reviews unanswered follow-ups after applying incoming replies. Suggestions join on X post ID in Discover and the Daily Queue. A pool that arrives before its suggestions remains available with a partial status. Existing conversations keep their messages when a newer delivery contains only recent messages.

Offline verification passed all 257 tests and the production build. Chrome verified the complete mocked lifecycle in unified mode, including a suggestion on the next GitHub page, acceptance into Daily Queue, a public reply with its text, two DM conversations, an unanswered follow-up and a repeated refresh. There were zero webhook calls.

### Writing instructions and delayed delivery · 1 December 2026

The writing corrections are in the isolated `codex/writing-corrections` worktree. A fresh Study generation with v3 configured opens the corresponding v3 outline. Historical outlines and results retain their request identities. New private briefs leave the old weekly theme empty and keep the educational project separate from the subject. They separate writing methodology and founder voice from citable evidence, use only supported structural observations, and check quoted creator lines against the selected text. Study keeps checking the same request after the slow warning and can recover a completed private request before another outline can send.

Article briefs incorporate the backend writing improvements from PR #39, including dedicated method and voice excerpts, the synthesis handoff, reader transformation, prior arguments and bounded strategy context. Private Notion, existing response envelopes, source permissions and manual publishing remain in use. The exact corresponding routine instructions are in [Business Buddy writing corrections](business-buddy-writing-corrections.md). The live writer still needs that handoff applied before a paid quality test.

Offline verification passed all 259 tests in the configured suite and the production build. The supplied Business Buddy parsers accepted mocked v3 Study and article briefs. The existing result for outline #43 was accepted by the regular reader on an isolated SQLite copy, with its saved draft intact. Chrome showed a delayed mocked draft transition from slow to ready in the editor with Journal attribution. No live requests or live database changes were made.

### Study writing knowledge and editorial feedback

Automatic and Combine all now draw from the same approved corpus. With no chosen idea or writing instruction, they have no default subject and do not send the active educational project as context. A shared 10,000 UTF-8 byte budget covers the serialized Journal, Idea Bank and Notion arrays. Explicit selections remain complete. The selector rotates across roots and branches, considers earlier drafts and published posts, and supplies bounded surrounding context with source identity. When there is no subject, it prefers unused passages before similarity to earlier arguments. Published voice examples and the writing method keep separate budgets. Source permissions and result validation still apply.

The optional `*` Notion allowlist line includes pages shared with this integration. Discovery paginates, retains incremental traversal and excludes the calendar, private transport, generated briefs and results, and archived or trashed items. Existing explicit roots remain in effect. The read-only audit reconciled the live sync count against accessible pages, database data sources, excluded operational pages and pages outside the configured roots. Every page in the current approved roots was accounted for. The live sync settings were left in place.

One-click reviews remain available. Optional feedback stores the full reason and an independent preferred draft against the generated sample. General principles remain eligible across topics while topic-specific corrections and audience metrics retain their separate meaning. The existing handler receives a bounded reason excerpt. The optional creator comparison and repository-owned editorial instructions remain off until Business Buddy confirms the coordinated receiver update. [Exact handoff and activation](business-buddy-writing-corrections.md)

All 277 tests, standalone TypeScript checks and the production build passed. Offline briefs assembled from a disposable SQLite snapshot stayed within the shared knowledge budget and rotated selections. The historical receiver parser accepted the default wire shape. The new feedback-scope field requires the coordinated receiver update before activation. Live writing quality remains an acceptance check.

The pre-activation revision `acc.study.writer.v2` adds the founder’s voice defaults, an internal reader-understanding check and stronger editorial guidance on source selection and repeated corrections. It treats creator notes and personal examples as optional evidence for craft and argument, respectively. Shortened creator excerpts now include an omission marker within the 300-code-point limit. [Updated receiver version and digest](business-buddy-writing-corrections.md#coordinate-the-repository-owned-study-writer-contract)

### Article topic discovery

Suggest 3 topics now uses broad discovery by default. Suggest topics for active project is available when a project is active. Broad requests rotate contextual excerpts from approved knowledge and consider cached creator and trend observations, relative reach, linked public replies, earlier arguments, interests and recorded project gaps. Signal limitations stay visible. ACC preserves legacy recommendation cards and can show structured recommendations with verified source excerpts and links when Business Buddy returns the updated fields. [Article discovery contract](article-workflow.md#topic_suggestions)

### Study writer V3 synthesis

Combine all selects idea-bearing passages ahead of page metadata when the founder supplies no topic. The private V3 brief adds a bounded list of recent subjects for repetition checks. External Notion material can support a grounded interpretation through an insight reference. Writing guidance remains craft evidence. V3 forwards whole eligible rejection reasons and defaults combined outlines to general feedback.

Credential screening covers Notion sync, writing candidates and brief assembly. Older local records and backups are left in place. The opt-in credential audit is read-only. [Receiver registration and deployment order](business-buddy-writing-corrections.md#coordinate-the-repository-owned-study-writer-contract) · [Synthetic editorial benchmarks](editorial-benchmarks.md)

Offline verification passed all 289 tests and the production build. A synthetic SQLite file had the same SHA-256 before and after the credential audit. V3 activation is pending Business Buddy registration and validator alignment. Editorial quality still requires founder review.

### Study relevance and required pattern analysis

Combine all now ranks the full approved corpus using topic and pillar relevance, with no area rotation or recency preference. It uses an optional working subject, a selected idea or an evidence-backed topic from approved knowledge. An outline without an aligned topic stops before dispatch. The private brief and **How this was written** record which sources were considered, sent, excerpted and excluded. Irrelevant evidence can stay out even when space remains.

The opt-in V3.1 contract adds field-specific failures for missing or malformed pattern analysis and unexplained reviews. It records how each borrowed move serves the draft. Earlier receipts retain their original validation rules. Business Buddy needs the [V3.1 receiver instructions](business-buddy-writing-corrections.md#v31-relevance-and-required-pattern-analysis) before activation.

### Study posts stop when the argument lands

Short and long posts now stop when the one argument lands. The founder voice seed treats one-line fragments and blank-line stanzas as the default, and a plain direct takeaway is allowed. The opt-in V3.2 contract checks that the draft stopped, and it rejects an over-long sentence or a post past the word ceiling. V2, V3 and V3.1 receipts keep their original validation. Business Buddy needs the [V3.2 receiver instructions](business-buddy-writing-corrections.md#v32-stop-when-the-argument-lands) before activation.

### Study creator idea and source fit

V3.3 uses the creator’s idea to search all approved knowledge in Automatic and Combine all when a subject or Idea Bank entry is absent. The search excludes unpinned archives and gives less weight to project operations. The private result explains the creator’s idea, the founder’s own angle, and why each cited source fits. If nothing matches, ACC stops before sending. Earlier receipts retain their validation rules. Business Buddy must align the [V3.3 receiver](business-buddy-writing-corrections.md#v33-creator-idea-and-source-fit) before ACC restarts.

### Write editor and delivery reliability · 1 December 2026

The real private result for outline #45 arrived and was cached, but an empty browser buffer overrode it. Write now applies a completed sample in an untouched editor and preserves typed edits, saved drafts and intentional clears. When writing is already present, the separately reviewable sample opens automatically. A new sample uses the displayed request ID as its replacement precondition, so replaying that action after a replacement has finished reuses the result.

Write shows immediate generation feedback, resumes polling after refresh or returning to the outline, and continues checking delayed or temporarily unreadable results. A final writer rejection displays its reason and preserves the editor and previous sample.

Verified the existing 297-character #45 result and source attribution in the original regular Chrome tab after reloading. In an isolated Chrome session with mocked transport, three intentional clicks produced three requests across refresh, navigation and a transient Notion failure. The replacement preserved the unsaved edit, and a rejected request displayed its real error. The full suite passed 261 tests and the production build passed. No paid generation or live database edits were made.

### Session · Master Content for Study → Use Pattern

Added an offline review implementation for the founder's Master Content Creation Prompt. Its new writer contract retains the private Notion transport and the stored V3.3 receipts. The writer gets distinct intellectual evidence, strategy, voice, craft and feedback inputs. BGE-small searches passages from eligible stored documents and recovers exact identifiers. ACC keeps the full selection audit locally. Later activation requires approval, receiver registration and a verified read budget.

The scoped Notion inventory comparison found no missing page rows under the approved roots. Some extracted bodies differed from the live source despite matching edit timestamps. Attachment and reference contents remain outside the verified extraction. The comparison used read-only access and did not sync. The ten-case offline replay is a retrieval and packing check. It cannot establish live writing quality.

Across those ten cases, V3.3 packed nine source records with mechanism cues. BGE-small semantic-first at 16,000 evidence bytes packed eighteen. Both produced a cue in six cases. The 24,000-byte replay exceeded the provisional total transport ceiling. V4 remains disabled while the founder reviews the instructions, applicability of selected evidence, and coverage gaps.

The V4 contract review removed the fixed short-post limit and requires a concise single-point short format. V4 now admits relevant founder-written reasons and actual saved corrections with approved source lineage. Bare decision status stays in history. An offline replay of saved outline #34 delivered two written reasons and one before/after comparison, and trimmed optional recent-subject history to fit. Business Buddy must verify its actual reader with a complete 51,000-byte fictional brief before activation.

### V4 receiver parity and private replay

ACC now reconstructs creator evidence from V4 briefs without the legacy voice field, rejects malformed V4 rejection envelopes, and reserves the selected creator's post link for the structure reference. The approved Master Content Creation Prompt and retrieval are unchanged. The shared synthetic fixture pack exercises all output formats, legacy length rules, source grounding, learning, and card design. The full ACC suite passed 347 tests and TypeScript checks passed.

Business Buddy matched all 41 shared cases after routing rejected V4 results through the V4 validator and removing an unapproved three-word minimum for rejection details. The receiver passed 1,397 tests across 19 suites. The ten older failures were outdated fixtures or baseline assertions. Both sides replayed the exact captured brief for saved outline #34 with an identical deterministic response digest and rejected its tampered learning quotation. The ACC replay used an in-memory database and preserved the saved edit.

The receiver's Notion tool left a system-owned cached copy of the private replay. The temporary Notion source page was archived. Business Buddy reproduced the caching behavior with synthetic evidence and reported that bot processes share access to the platform-synced cache. It could not confirm platform-side access or identify a supported no-cache read or purge operation. On 4 December 2026 the founder accepted the identified risks for the local ACC installation and approved activation after receiver verification. The feature remains off by default for other installations.

### V4 editorial feedback scope

V4 now matches a topic-specific review and its preferred draft against the subject actually reviewed or the same Study selection. Wording in a previous correction and incidental words in the full creator post cannot establish topical relevance. General feedback remains available across subjects when its original sources are still permitted. The approved Master Content Creation Prompt and receiver contract are unchanged.

V4 sends `feedback_scope` only on the approval or rejection record. Its paired comparison keeps the before/after excerpts and remains subject to the same local selection rules. The sample displayed while another request is pending or rejected is labeled as a previous sample. A confirmed invalid-request rejection leaves **New sample** available as an explicit action and preserves the earlier sample and edits.

### V4.1 Study pattern and idea

An original V4 brief allowed the writer to return zero creator moves even in the unchanged format. V4.1 anchors the writing to the creator’s central idea and defining moves unless the founder explicitly changes subject or format. Same-format results without evidenced pattern moves fail validation. Explicitly different formats retain the existing adaptation path. This revision keeps the original request and draft validation available for historical contracts. An offline replay packed the revised instructions and the full relevant feedback pair into a 50,952-byte brief, within the existing private Notion limit.

On December 4, Business Buddy verified the same contract hash, tested both the V4.1 pattern rule and earlier V4 compatibility on the deployed receiver, and enabled V4.1 independently of older contracts. Regular ACC then selected V4.1 for new Study requests. The isolated suite passed all 348 tests and the production build. Verification used offline fixtures and the existing saved request without generating copy.

### Dec 5 — Relevant experience in writing briefs

The original short-post brief filled its evidence allowance before two relevant approved pages could be included. Study now uses the explanatory text for search when a creator opens with a short label and gives the most relevant passages from distinct sources a first pass before expanding individual documents. It retains the existing semantic threshold, exact-ID recovery, source restrictions, pinned material and transport budget.

The owner-confirmed firsthand excerpt is verified by position and digest in the existing local settings. It is retrieved as documented founder experience only while the exact wording still matches. The surrounding Notion material retains its existing role. Article writing can use the same verified excerpt when its topic matches. The original request replay surfaced both previously omitted sources and fit below the existing ceiling. The full 350-test suite and TypeScript checks passed. No writer instructions, webhooks, or models were changed or triggered.

After Study imports a batch, **View latest Study results** opens only the posts in that batch. The all-posts library remains accessible. While a search is pending, **Check results** refreshes the status without starting another search.

### Dec 5 — Topic-scoped feedback and X Spaces

Current Study briefs keep previous draft comparisons and the full reason with their original subject. A review marked reusable across topics contributes only standalone writing advice outside that subject. The complete feedback and the exact historical brief stay in SQLite. Unpinned Study sources share the existing evidence budget, with an individual context cap so one document cannot dominate. The writer contract and publication controls are unchanged.

Incremental Notion sync checks the child lists of approved roots and known containers even when the parent edit timestamp stays unchanged. It still reuses unchanged leaf bodies. This recovered the transcript index and three X Spaces transcripts within an existing approved root. Timestamped excerpts are eligible contextual evidence. A machine transcript with unlabeled speakers cannot establish a founder claim without a separately confirmed passage. No generation was started.

Study searches consecutive timestamped turns as overlapping windows and sends one continuous window per transcript. In the offline replay, the full topic-specific comparison stayed out and the research passage stayed in. The automatic creator query did not rank the intended December 4 discussion highly enough to select it. A narrower topic query located the relevant timestamped window. The existing local index was warmed for the new passages. All 352 tests and TypeScript checks passed.

### Founder voice examples from published work

The approved founder voice page is the living reference. Its existing Notion sync preserves headings and draft blocks so writing briefs can include a complete, relevant comparison in the existing voice field. Study and the article writing stages prefer the same format, then relevance and newer entries. The comparison keeps the original and final published text distinct, with the assistant revision and complete editorial notes when space permits. Cross-format examples guide voice and editorial judgment. They do not set the subject, supply claims, or establish X performance.

For a new example, append a dated heading, `Format: …`, and separate headings for the original draft, optional assistant revision, founder-published wording, and editorial observations. Use Notion code blocks for the draft and published wording. For long work, record comparable excerpts under those headings if the full versions would exceed the voice allowance (3,000 bytes in Study, 1,536 bytes in articles). ACC skips a comparison whose required pair does not fit and keeps the existing voice guidance when no complete comparison fits. The page and SQLite remain private. The change adds no writer contract fields or model calls. The December 4 replay kept all three versions and the existing SQLite feedback pair within the existing Study transport limit.

### Dec 6 — My winners content learning

Study → My winners defaults to 30 days and can search saved posts across 7, 14, 30, 90 days or all time. The individual reach board, worthwhile marks, revisit dates and article preparation still work. The recurring panel looks for repeated idea phrases and confirmed variations, and groups visible structures such as question openings, lists, stories and reframings. It compares dated reach within 36–60 hours or 144–192 hours. Each baseline requires five posts. A recurring result needs three examples and at least two thirds above usual. Existing verifiable snapshots contribute alongside new captures. These are observational reach signals. Editorial preference, replies, bookmarks and subscriber outcomes retain their own meaning.

Rewrite from a different angle opens Write without generation. The verified complete personal post establishes the subject and is included as a pinned source. A verified Study example supplies craft and the existing private writer sends the current Master contract, approved knowledge, founder voice and editorial learning. Earlier variations and measured reach are included as distinct planning inputs. Generate still requires a click. The existing publication sync links a variation when its confirmed full text uniquely matches what was sent to X from the editor. Edits made directly on X may prevent an automatic match. The old rewrite results remain readable.

Historical posts can be imported locally from the owner’s X archive. `node scripts/content/import-x-archive.mjs data/acc.sqlite <path-to-tweets.js>` previews the import. Add `--apply` only for an approved import. Apply takes a SQLite online backup, verifies integrity and runs the merge in one transaction. The importer reads standalone posts without executing the archive script, preserves verified existing text and records, and leaves history without dated reach as unmeasured. If the export splits posts across files, preview and import each posts file. Keep the archive, backups and founder data outside Git.

Verification on December 6 included 355 passing tests, TypeScript and an isolated production build. Regular ACC rendered the new board on port 3000. The pre-deployment backup passed its integrity check and the live Journal, drafts, samples, writing requests, feedback, knowledge and published-post counts matched it. The 46 live posts still did not meet the recurring threshold for an idea or structure. Transport, rewrite and publication tests used fixtures and started no live generations.

### Dec 6 — Published-post sync recovery

The last automatic personal-post sync rode the November 30 People batch. Pausing discovery paused that combined request. The old manual sync treated rejected webhook responses as success and gave no receipt status. My winners now starts an explicit personal-post-only request, shows rejection or missing delivery, and prevents duplicates while waiting. It checks GitHub for the result without sending another X request. My winners follows GitHub issue pagination, merges unique posts across matching issues and retains the latest dated metrics. The scheduled discovery behaviour remains untouched.

One live personal-post-only run returned 16 complete posts with impressions, likes, replies, reposts and bookmarks. All 16 imported in regular ACC, which went from 46 to 62 published posts. The delivery included December 4–6 IST. The existing request does not specify a date range or return a pagination cursor, so those records only establish the coverage of that delivery. A bounded receiver-side catch-up is required to verify posts between the previous coverage and the December 4 start. No writing or discovery ran. The full 357 tests and TypeScript checks passed.

### Dec 6 — Published-post backfill and automatic refresh

Business Buddy paginated the exact December 1–3 IST range and delivered 22 posts through the existing personal-post issue. ACC verified and imported all 22 with full text and all five public metrics. The per-day totals were five, seven and ten. One self-reply classified as a possible thread item may instead belong to a conversation. The December 4–6 records remained intact, for 84 total published posts.

The regular ACC server now checks the existing published-post feed on startup and every ten minutes. It requests at most one automatic refresh per IST day while the server is running, even with discovery paused. The daily People batch and the standalone worker share the same reservation, and manual sync cannot send a duplicate while delivery is pending. The server imports late results during a subsequent check. Each refresh keeps ACC's dated performance snapshots. Restarting regular ACC verified the live worker's successful GitHub check while discovery stayed paused and the previous request timestamp was unchanged. All 359 tests and an isolated production build passed.

### Dec 6 — Automatic Notion knowledge refresh

The existing Notion integration now checks on startup, then reassesses freshness every two minutes. A background scan is due after eight minutes. New writing and planning tasks use a shared freshness check before building evidence and request a refresh if the current scope is older than ten minutes. The check can wait for the shared sync for up to twenty seconds. A timeout or unavailable snapshot holds the task without dispatching a writer request. Navigation and Journal autosave still use local SQLite. Notion updates enter the same local snapshot read by the existing relevance and attribution rules. Synced Notion references and attachments are not followed outside the approved hierarchy.

The live workspace setting now includes `*` alongside the existing explicit entries. The read-only first scan found 301 eligible pages, 275 with content, up from 290 and 267. The private transport and publishing calendar stayed excluded. Child listings and database queries use pagination. Reused metadata avoids fetching unchanged pages unnecessarily, and rotating leaf checks catch nested edits without an updated page timestamp. A failed traversal keeps the previous snapshot. Notion search visibility may lag, and recently shared top-level pages can appear first on a later scan. An integrity-checked SQLite backup preceded the scope change.

After restarting regular ACC, the startup worker completed a live workspace scan in approximately four minutes. Journal, drafts, writing requests, editorial events, article projects and published-post counts matched the backup. Verification passed 362 tests and the production build.

### Dec 6 — My winners post browser

My winners uses the same card component and responsive grid as creator Study posts. Selecting a card opens the saved text, media and metrics inside ACC, with a separate external X link. Revisit dates and project association are in the expanded view. It retains the time window and search when returning to the list. Posts whose full text is unverified keep that label.

Verified the live card click, full-text view, metrics, secondary disclosure and return to the list in the browser.

### Dec 6 — Daily Content direction

Content shows one starting point and up to two alternatives for the current India date. It assembles them from the same local evidence used by Article Discovery, My winners, Study and Write. Starting points can come from a saved question, Journal observation, reader reply, educational gap, verified published post, approved Notion discussion or development note, or an existing article interview. Each suggestion links to its evidence and keeps a relevant reading or creator craft example separate. The shortlist refreshes when local inputs change. The recent history records source identifiers and text fingerprints so an earlier idea does not keep returning under a new link.

The morning pass does not run a model, perform another sync, or send a writing request. Its passage matching uses shared, relatively distinctive terms from full eligible documents. It can miss connections expressed in different vocabulary. A reader reply is evidence of what that reader said, and reach is a separate observation. Journal retains its existing editor. Developing a direction uses Article Prep and preserves any existing article attached to the direction. Publishing and generation still use their existing explicit controls.

A replay of November 30 through December 6 against an integrity-checked local SQLite copy produced 21 distinct directions, 18 related readings and 13 creator craft references. The regular localhost browser showed the shortlist, expanded alternatives, preserved the selected direction in Journal and opened a linked Study card. TypeScript and the isolated production build passed.

### Dec 6 — Conversation-led People discovery

Discover ranks recent posts by what the author contributes to a conversation. A supported topic needs a concrete observation, explanation, distinction or substantive question in the post itself. Follower size, engagement rate and builder labels carry no ranking weight. The existing relationship exclusions, explicit safety blocks, skipped posts, opt-outs, 72-hour window and result limits still apply.

Local interest weights use approved Notion notes and saved discussions, verified published posts, saved public replies, and existing reply and skip feedback. Recent conversations and reactions contribute more than a long, old reading list. Discussion material without speaker labels indicates subjects worth exploring, with no personal attribution. The task derives weights locally and uses them to rerank already delivered results. It allows one rotating search subject per pillar so new material has room to surface.

Business Buddy's network discovery receives a compact list of allowlisted subject IDs when adaptive focus is enabled. The existing nine searches cover the adaptive plan with the same page limits. Comments, replies, writing and published-post sync use the existing paths. No private excerpts, citations, page titles or contact records are added to the webhook. See [receiver handoff](../scripts/network5/README.md#optional-adaptive-focus).

### Dec 7 — Discovery-only refresh

An integrity-checked SQLite online backup and copies of the original cache files were saved locally before clearing recommendations. The refresh cleared 25 untouched discovery placements, archived 22 discovery-only contacts, kept the three pre-existing contacts in Relationships, and cleared the existing pool and reply-suggestion cache. Existing relationships, interaction records, chats, history, and safety rules were preserved. A new discovery-only timestamp and archived post IDs prevent older or legacy batches from repopulating Discover. Reply and conversation sync still use their existing rules. Old taste signals remain in history under a new ranking cutoff. The regular Discover, Relationships, and Daily Queue routes returned successfully. The focused suite passed 30 tests and TypeScript passed.

### Dec 7 — Daily Queue actions

The unified Daily Queue uses recent synced evidence to choose an action independently of the relationship stage. It prioritizes fresh replies to the founder’s posts and replies, then recent discussion posts available from the existing feed and explicitly queued posts. It can also surface a recent DM when the other person sent the latest message. The freshness window is 72 hours. Confirmed replies are matched to the original X post ID. A reply draft does not complete an action. Logging a response against a new target keeps the original relationship record and records the exact target for future checks. Existing safety blocks and discovery exclusions still apply.

The SQLite online backup passed its integrity check. The initial backfill added 30 reply receipts from the existing local cache and preserved the existing relationship and content records byte for byte during that transaction. Verified in the regular browser that the original stale action had cleared and both replies remained available in the contact’s interaction history. All 385 tests, TypeScript and the isolated production build passed. Queue verification did not send a discovery request.

### Dec 7 — People discovery feedback and author evidence

The first live batch showed that generic topic words and rhetorical questions could qualify a customer complaint or news reaction. ACC now screens for those purposes, caps the value of term repetition, and gives more weight to a developed observation. The founder's two positive judgments inform future topic selection and prioritize those exact examples. The two explicitly rejected posts stay out of future batches by exact ID. These records are neither public replies nor person-level safety blocks. The backfill took place after an integrity-checked SQLite backup and left existing relationship history intact.

When the existing searches return several posts by an author, the updated receiver scripts can include up to two separate examples. Duplicate posts, near-duplicate wording and multiple entries from the same thread add no supporting evidence. Regular ACC can show and rank using these examples and accept an optional, directly quoted qualitative review from the existing reply-suggestion pass. The first batch supplied only lead posts. The local replay retained three results, and the regular browser showed the two founder picks first. All 389 tests, TypeScript and the isolated production build passed. The remote script and reply-suggestion update are documented in [the receiver handoff](../scripts/network5/README.md#assessing-a-persons-thinking). No new searches were run.

Business Buddy confirmed that unattended runs now use the updated People scripts. The installed script hashes match the shipped package. Offline routing retained nine searches and both existing JSON deliveries preserved the new evidence fields. The receiver checks exact excerpts before publishing and drops only a malformed optional review, keeping the original suggestion fields. An offline replay of the earlier search results retained 19 of 22 candidates and supplied no supporting posts for individual authors. The live connector requires omitting `author_id` from its requested post field list. Existing responses still supplied author attribution, which the scorer requires before recommending a person. Regular ACC has adaptive focus enabled and discovery unpaused.

### Dec 7 — Discover replies and public conversations

Discover can record an already-sent reply and start tracking that relationship in one action. Regular People checks the existing deliveries every minute while the page is visible. Verified public replies are matched to their exact parent posts and shown with the earlier conversation in the Daily Queue. Public reciprocation advances the relationship to a public conversation. A DM takes an actual recorded or synced DM. The unified results check no longer advances waiting contacts on a timer.

The first verified thread had not reached the GitHub reply feed. It was imported through the existing sync path using public X permalinks after a checked SQLite backup, with the global sync cursor unchanged. The on-demand suggestion uses a fresh authorised Notion snapshot, the existing Study retrieval and the private Notion writer. Replay, delayed result handling and source validation were exercised with mock deliveries. Live generation remains gated by [the Business Buddy receiver update](people-reply-receiver.md). No generation or X connector query was sent to verify the changes.

### Dec 8 — People receiver compatibility

Business Buddy reported that the December 7 reply reads were skipped before feed assembly. The deployed receiver now incorporates reply sync into the existing daily published-post request as well as the morning discovery request, with the same daily reply-read budget. The local published-post worker was already running independently of discovery. ACC now imports reply deliveries from issue #24 even when the older same-title issue #7 appears first in the GitHub list. The private reply brief uses the receiver's `target_post` and `knowledge_excerpts` names. Rejections with matching identities can include provider error details, which ACC keeps out of the user-facing message.

The isolated suite passed all 388 tests and TypeScript. Regular ACC rendered the enabled suggestion button with the previously verified conversation present. Verification sent no writer request. A new live reply feed delivery remains to be confirmed on the normal daily run.

### Dec 8 — People post cards and reply delivery

The receiver rejected the first contextual reply brief because the target object lacked its own numeric post ID. The reply result was a rejection on the correct saved request's private page with an empty post ID. ACC now sends `target_post.id` and recognizes this specific pre-generation rejection without relaxing the identity checks on completed replies. Rechecking the saved result resolved the waiting state. No draft was generated.

Discover, Daily Queue and relationship details use clickable post cards with exact X permalinks. Verified conversation ancestors appear in order. The reply editor loads a generated suggestion when the editor has no draft, keeps existing edits, and copies the current text for manual posting on X. The shared draft follows the exact target when moving between People views.

Chrome displayed the Discover cards and Will's conversation in order. The selected card opened Will's exact X reply. The live relationship detail rendered the same thread and reply controls. All 390 isolated tests, TypeScript, and the production build passed. Completed suggestions were verified offline. No second request was generated.

### Dec 8 — Manual People replies and delivery status

The corrected People request completed and regular ACC imported the reply from its original private result page. The brief contained three Notion excerpts and one published post. The result reported no cited sources. The sender now records whether the webhook acknowledged a request, alongside private result delivery, and never retries an ambiguous submission automatically. “I replied” opens a separate form for the exact sent text, even when writing is still in progress. The founder's verified public reply was recorded through the regular interface and left the Daily Queue. Issue #24 still had no newer delivery, so automatic X reply sync remains unverified.

### Dec 8 — Visual posts in My Winners

My Winners surfaces bookmarked visual posts while their reach measurements are still too young for ranking. Expanded posts show reviewed visual notes tied to the exact saved image set. The breakout reading guide's 15 images were checked individually against the original post and its public count correction. The confirmed X metrics were recorded as an additional snapshot without changing the full-feed cursor. Sparse metrics refreshes preserve saved images.

Reviewed visuals can seed distinct image drafts across the three pillars, with relevant passages from the existing authorised Notion corpus. Drafts use the existing private writer and confirmed-publication history. Variation results keep reach, bookmarks and reposts separate from newsletter outcomes. An optional unique Beehiiv link can be used in a follow-up under a variation. ACC shows signups only when that tag appears in the existing subscriber data. Per-post follows and untagged newsletter attribution remain unavailable.

Verified the recorded reply and empty Daily Queue, the reviewed post and three Notion-backed opportunities in regular ACC. All 401 tests and the isolated production build passed. No generation or live discovery was started during verification.

### Dec 8 — Discovery without generated suggestions

A valid discovery pool completes the current request in both manual and automatic checks. An empty delivery also completes it. The People refresh no longer looks for the suggestions issue. Local adaptive ranking, supporting posts, existing cached suggestions, and on-demand contextual replies remain available. The request timestamp now records when dispatch starts, so a fast response can satisfy the same request.
