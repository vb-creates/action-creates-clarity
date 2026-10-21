# Action Creates Clarity

A local daily business copilot for VB: save an unfiltered thought dump, connect it to prior context, and turn it into a reflection, three X post candidates, one real People conversation when configured, and one concrete BUILD action.

## Launch locally

Requires **Python 3.11 or newer** and a modern browser. The app uses only Python's standard library; there are no packages to install and no frontend build step.

In PowerShell:

```powershell
cd "C:\Users\Vaibhav\Documents\Codex\2026-09-04\action-creates-clarity-v0"
python run.py
```

Open **http://127.0.0.1:8000**. Keep the terminal running. Stop with `Ctrl+C`, and use the same command to reopen the app later. If needed, use `py -3 run.py` instead of `python run.py`.

If port 8000 is occupied:

```powershell
python run.py --port 8001
```

Open the URL printed in the terminal. Run only one server against a given database.

## Your daily flow

1. Open **Today**, choose a date and title, and paste your thoughts. Multiple sessions on one date are supported.
2. Click **Process Session**. The raw session is committed to SQLite before generation starts. When People is configured, ACC finds one evidence-backed commenter under Dan Koe's newest usable public post.
4. Read the reflection, copy a post, consider a genuine conversation, and complete the one BUILD action. Post status and build completion are saved locally; the app does not publish or contact anyone.
5. Use **History** to reopen original text and outputs, and **Memory** to read personal/business context with source-session links.

Unsaved form drafts are retained in this browser. Processed sessions are stored in the database and survive browser/server restarts. Long inputs are supported up to 100,000 characters. Older sessions with manually supplied networking candidates remain readable.

## POSTS: durable session writing

Open **Posts**, choose a saved session, and select words from its original thoughts or clarification answer. Choose **Use selected words** (or **Use entire source**), select **X post** or **Builder journal**, then **Create draft**. You can also start from an existing candidate in that session. Daily processing is not required to write from an already saved raw session.

The new writing record is separate from original sessions and candidates. Source selections start as a clearly described local excerpt; long starting material is shortened to fit. Existing candidates retain their original text, rationale, and individual generation mode as provenance. Local recoveries inside an AI-mode session are labeled separately. Older candidates without reliable generation facts show **Generation mode unknown**; a parent session's mode is never used as proof. Draft creation performs no provider calls and uses no connected Git/Codex context. Review the excerpt/candidate and write your own version in the editor.

**Save draft** persists the exact submitted text to SQLite. Reopen from the session's saved writing list or the draft's URL after refreshing/restarting. **Duplicate saved draft** creates an independent copy and retains its source and parent revision. **Copy saved draft** checks the current saved revision before copying; a readonly saved-text fallback is available if clipboard access fails. Publishing is manual. JSON Export includes each session's `writing_drafts`.

X drafts use ACC's existing URL-aware weighted 280-character contract; builder journals allow 10,000 Unicode characters. Both have a 10,000-character physical text ceiling. Saves reject overlong text rather than truncating it. This is ACC's local contract, not certification against every X platform counting rule. The editor displays character counts and disables invalid saves.

Save before navigating away: unsaved edits stay only on the current page. Refresh/close warns while edits or an editor operation are pending. A stale save or duplicate returns HTTP 409; your unsaved text remains visible. Copy any local edits you need before selecting **Reopen saved text**, which deliberately replaces the editor with the current saved version. Revision counters prevent conflicting writes; historical edit versions and post-body search are not implemented.

Duplicate/Reopen visibly pause editing while pending and restore editing after a response or failure. A late input event is preserved defensively: Reopen will not apply its response over newer edits, and Duplicate will keep those edits on the current page instead of navigating away. A successful copy still appears in the session's saved writing list. Typing during Save remains supported.

Duplicate keeps that protection through destination loading as well as the POST. The original URL/editor stays in place until the copy mounts. If navigation fails, editing resumes with an error and **Retry opening saved duplicate** reopens the same saved copy without creating another. Save any local edits before retrying; the copy retains the snapshot originally duplicated. Late input during routing cancels replacement and keeps the source editor and revision basis.

The additive `writing_drafts` table and its provenance trigger are installed idempotently, independently of BUILD's schema-version sequence. Source fields are immutable. Per-candidate `content_candidates.generation_mode` and draft `candidate_rationale` metadata are additive. Generation modes are assigned locally after response validation/recovery, outside the provider's JSON schema. The initial POSTS schema upgrades atomically: only unsupported inherited mode labels and missing rationale are repaired, matched to the original candidate's ID/session/text/source; saved text, revisions, source quotes, timestamps, and BUILD metadata remain intact. Identifiable legacy local fallbacks retain their application-written rationale; other legacy modes remain unknown. A failed upgrade rolls back its columns, labels, and provenance guard together.

`PATCH /api/posts/{id}` remains a candidate-status operation and now rejects submitted text/unknown fields; editable text belongs to `PATCH /api/writing/{id}` with `{text, revision}`.

To exercise POSTS using only a disposable synthetic database, from the POSTS worktree:

```powershell
python -B tools/preview_posts.py
```

Open its printed loopback URL. This preview skips `.env`, clears provider settings, and permits POSTS mutations only. Ctrl+C removes the temporary database. It does not open the normal ACC database. Browser acceptance evidence and limitations are recorded in [the verification report](docs/posts-v1-verification.md).

Use `python -B tools/preview_posts.py --review-races` for synthetic three-second editor delays and one injected failure on each draft's first Duplicate/Reopen. The GET probe also applies to reload/copy: the first GET opens a draft, its second GET fails, and later GETs succeed. This flag is confined to the disposable preview. Its two candidate fixtures simulate AI generation and local recovery within the same AI-mode session; neither invokes a provider.

Use `--review-navigation` instead to delay the actual post-duplicate router refresh and destination GET by three seconds, failing the first request at each stage. This exercises retained text and retries during navigation, after the Duplicate POST has already succeeded.

## Enable the AI partner

Copy the example configuration once (do not overwrite an existing `.env`):

```powershell
Copy-Item .env.example .env
```

Edit `.env` locally:

```dotenv
OPENAI_API_KEY=your-key-here
OPENAI_MODEL=gpt-5.6-terra
ACC_AI_MODE=auto
```

Restart the server and refresh the page. The key stays on the server. `gpt-5.6-terra` is the recommended default live model. Its live requests use `reasoning.effort: low` and `max_output_tokens: 3000` to keep experiments bounded. After a provider response, the processed session records and displays API-reported input, cached input, output, reasoning, and total tokens. For Terra, it also shows an estimated USD cost using the configured current token rates; API token counts remain the source of truth. AI processing sends today's text, legacy supplied accounts when present, up to seven preceding sessions (6,000 characters each), source-linked Person and Business Memory, and recorded BUILD-action status to OpenAI. Memory entries distinguish goals, reported behavior, beliefs, hypotheses, decisions, observations, and reported external evidence. The exact context snapshot is retained with each result. The integration uses the [Responses API's structured output format](https://developers.openai.com/api/docs/guides/structured-outputs), with `store: false`, a 60-second request timeout, and local validation of counts, candidate identities, quote provenance, and post length.

Without a key, or with `ACC_AI_MODE=offline`, the core workflow runs as an **offline preview**. It produces rule-based prompts, standalone drafts assembled from the session, and quoted memory entries. These are not intelligent AI interpretations. Very short input may yield repeated language. An OpenAI provider failure or invalid output falls back to this mode with a visible explanation. People discovery is isolated: its failure never changes Reflection, Posts, BUILD, or Memory.

## People discovery

People is provider-independent. It can use the local `fixture` mode for development or SocialData to retrieve public X profiles, posts, and direct comments. People V1 begins with Dan Koe's newest usable original post, reads a small bounded set of direct comments, and selects one commenter whose actual comment adds a specific thought. It does not use popularity, follower count, business keywords, or bio length as a qualification gate.

To enable SocialData, add these lines to your uncommitted `.env`, then restart the server:

```dotenv
ACC_SOCIAL_PROVIDER=socialdata
SOCIALDATA_API_KEY=your-socialdata-key
# People V1 uses Dan Koe only. It checks up to three recent original posts.
ACC_SOCIAL_ANCHOR_POST_LIMIT=3
ACC_SOCIAL_ANCHOR_COMMENT_LIMIT=6
```

ACC never sends the raw session or ACC memory text to SocialData. It stores normalized public profile, post, and direct-comment snapshots locally as provenance. The People card shows Dan's post, the selected actual comment, a short explanation tied to that comment, the commenter's profile, and up to three recent original posts. You write inside ACC, then **Reply on X** opens X's reply composer for the exact post or comment; ACC never publishes, likes, follows, or messages on your behalf. Progress markers are user-reported only. SocialData failures remain isolated to People and do not change Reflection, Posts, BUILD, or Memory.

People V1 does not use broad public search or a configurable anchor list: it uses Dan Koe only. Set `ACC_SOCIAL_PROVIDER=disabled` to hide People, or `fixture` to exercise the clearly labelled local fictional-data preview without a key.

Completed outputs are retained as generated; opening or processing a completed session again does not charge for another call. To explore the same thoughts with AI after an offline preview, create a new clearly titled session. An interrupted generation leaves a saved session that can be processed from History after restarting.

## Authorized Git context in BUILD

Open **BUILD**, create or select a confirmed project, and use **Local Git evidence** to enter an absolute repository path. Read the metadata scope, check the authorization box, and select **Authorize repository**. Git must be installed. Each repository is bound to one project; merely mentioning a path in conversation grants no access.

ACC checks the repository on authorization and project entry, and before development questions. Repeated entry checks reuse a check for 15 seconds; development turns reuse at most five seconds. **Check repository** forces a new check. Capture has a 12-second overall budget and five-second subprocess timeouts. The panel retains the last successful timestamp after a failed check and labels old evidence as stale. **Disconnect / revoke access** immediately excludes the source from future BUILD requests; restoring access requires explicit authorization of the same path.

Authorization uses a durable project revision. Disconnect invalidates earlier pending grants and captures; a fresh explicit authorization starts a new revision. Snapshot, context and capture-health writes commit together only while that revision remains authorized. Existing evidence is retained as history, but cannot become current again until checked under the new authorization.

Prepared BUILD evidence retains its authorization revision internally. In ACC's single-process `ThreadingHTTPServer`, Git permission changes and the actual HTTPS request transmission share a fence: Disconnect either commits first and prevents transmission, or waits for an already-started transmission to finish before returning. DNS/TLS setup and waiting for the AI response do not hold that fence; socket transmission remains subject to the 60-second provider timeout. No SQLite write transaction spans network access. Redirects and automatic retries are disabled for Git-bearing requests. If access changes during generation, an atomic revision/response-attempt check rejects the reply without storing or displaying it; the exact user turn remains available for **Try again**, which builds fresh context. Safe failure diagnostics retain token usage when available. Evidence already transmitted cannot be recalled, and previously saved conversation history is retained.

The dispatch fence does not synchronize separate Python processes or database-path aliases. Run one ACC server process for a database. Cross-process dispatch fencing, streaming and alternate provider transports are unsupported; any future implementation must extend the same authorization boundary. SQLite revision checks still protect reply persistence across connections. Conversation attempts are identified by the saved user-turn ID and a fresh opaque attempt ID. The additive Phase 3 migration adds nullable `conversation_sessions.response_attempt_id`; existing conversations remain intact, and attempts do not depend on clock precision.

Ask “Where are we with this repository's development?” In live AI mode, BUILD receives a bounded, attributed Git summary, including branch, commit and tracked-change metadata. The absolute local path stays local. Git facts do not prove implementation quality, test results, or completed outcomes. Offline mode saves the conversation but does not provide an AI interpretation.

Capture reads only authorized Git metadata and safe tracked-file filesystem metadata, never source contents or diffs. Untracked/private paths and repository helpers are excluded. Normal repositories with a real `.git` directory are supported; config includes, linked worktrees, alternate object stores and reparse roots are rejected. Unstaged detection is conservative and can miss content changes that preserve size/time. There is no polling, Codex ingestion, task editing, or Git mutation.

Git metadata files must be regular, independently linked files with verifiable identities. Hard links, symlinks/reparse points inside `.git`, unsupported metadata file types and unverifiable link counts are rejected. This includes local clones sharing hard-linked objects. Metadata traversal is limited to 10,000 entries and checked before and after each Git command; repositories with larger metadata stores are unsupported for now. ACC assumes the authorized filesystem and Git installation are not controlled by a hostile process actively swapping files between checks.

## Local Codex connection foundation (Phase 4A)

Inside a confirmed BUILD project, **Local Codex connection** accepts an absolute Codex data root and the explicitly approved repository path. Review the scope and check the consent box, then select **Authorize Codex metadata**. This does not scan the source. **Check activity metadata** runs a bounded structural check; **Disconnect / revoke access** invalidates pending grants and discovery writes. Restoration requires a fresh consent action. No background scanning or automatic ingestion is implemented.

The replaceable local adapter supports the undocumented `state_5.sqlite` metadata index and indexed `sessions/YYYY/MM/DD/rollout-…-UUID.jsonl` files only. It selects repository-scoped IDs, paths and timestamps from the index, inspects file metadata, and reads one final newline byte to detect incomplete framing. It never parses journal bodies, reasoning, conversations, command output, patches or attachments, and never reads Codex auth/config files. A newline confirms framing only, not valid JSON or truthful activity. Aggregate counts and fixed skip/error categories are stored locally; IDs, journal paths, titles and transcript contents are not persisted. No Codex evidence enters BUILD AI prompts or user memories yet.

Migration v6 adds `build_projects.codex_authorization_revision` (default zero) and `connected_local_codex_sources`; existing Git evidence and conversations are retained. Source registration/project links reuse Connected Context. SQLite transactions compare consent revisions and discovery attempt IDs atomically; stale writes cannot override revocation or newer attempts. Local connection responses share Disconnect's single-process fence and a five-second socket timeout. Already transmitted responses cannot be recalled; multiple ACC processes/database-path aliases are unsupported for this transmission ordering guarantee. Durable revision checks still protect persistence across database connections.

Git and Codex connections for a project must use the same normalized authorized repository path, whichever is connected first. This is checked in the authorization write transaction; a rejected mismatch changes neither connection. Saving project details returns both connection states without scanning Codex again.

Discovery reads the index immutable/read-only without its live WAL; it may lag uncheckpointed Codex activity, which the panel discloses. Missing or unsupported indexes fail closed. Limits are 200 matching records, a five-second query/discovery budget, 64 MiB index size and 256 MiB per journal. Oversized, missing, incomplete or unsafe files are skipped. Symlinks, reparse points, hard-linked files, unknown identities, UNC paths and traversal are rejected. On Windows, `GetDriveTypeW` must classify each path's drive as removable, fixed or RAM disk before filesystem access; mapped remote drives, unknown/missing volumes and failed classification are rejected. The API is loaded only from the system DLL directory. This is OS volume classification, not attestation of an underlying storage backend. No directory-wide transcript scan or command execution occurs. File identity checks assume a trusted local filesystem; they cannot eliminate hostile concurrent file replacement or interrupt an OS filesystem call that itself stalls indefinitely. This is structural discovery, not proof of tasks, tests, completion or next actions. Automatic ingestion and the eventual grounded “What should we do next?” experience remain future phases.

## Sample workflow

The **September 4 example** button loads the supplied voice sample and explicitly labeled development themes. Nothing is saved until you click Process Session. Loading an example will not replace an existing draft.

Use a separate database for experimentation so examples do not enter your real memory:

```powershell
python run.py --port 8001 --db data/dev.sqlite3
```

## Persistence and backups

The default database is `data/clarity.sqlite3`, created automatically beside this project. `ACC_DB_PATH` or `--db` overrides it. Keep `data/` when moving the project. Raw-session edits and deletion are blocked by database triggers; outputs and memory are committed in one transaction. Personal and business memory are distinguished by `kind`, evidence type (for example, stated goal, reported behavior, hypothesis, or external evidence), and source references. Changed beliefs are appended rather than replacing earlier statements.

**Export** downloads a readable JSON copy of every session, output and memory entry. JSON import is not included in V0. For a restorable backup, stop the server and copy the entire `data/` directory; restore that copy while the server is stopped. SQLite WAL files may exist while the app is running, so do not copy only the main database during a live session.

This is a single-user laptop app bound to loopback. `.env`, SQLite files and local drafts contain private data; they are excluded from Git where applicable. Static serving is restricted to the UI assets. There is no authentication, billing, cloud deployment, or multi-user support.

## Development and verification

```powershell
python -m unittest discover -s tests -v
python tools/check.py
```

For synthetic verification that must skip `.env` and deny external sockets, use `python -B tools/test_offline.py discover -s tests -v`. Tests use temporary databases and mocked providers; the POSTS suite also stops/restarts real disposable server processes. `tools/check.py` includes the POSTS editor's Node tests when Node is installed.

Tests use temporary databases and mock external AI calls. They cover the HTTP daily flow, immutable raw logs, transaction rollback, restart recovery, prior context, output grounding, candidate parsing, status persistence, and long inputs. `tools/check.py` checks Python/JSON syntax and JavaScript syntax when Node.js is available; Node is not needed to run the app. No numeric coverage threshold is configured.

Source changes require a server restart for Python and a browser refresh for HTML/CSS/JavaScript. `.editorconfig` defines indentation and whitespace conventions. There is no dependency lockfile because there are no third-party runtime dependencies.

```text
run.py                  Local entry point
src/server.py           Loopback HTTP routes and input validation
src/db.py               SQLite schema, persistence and source references
src/processing.py       AI prompt/schema, validation, offline processor and People isolation
src/config.py           Environment configuration
src/social_provider.py  Provider-neutral social account and post contracts
src/social_discovery.py Local discovery, filtering, caching and ranking service
src/fixture_social_provider.py  Local-only Phase A1 fixture adapter
src/socialdata_provider.py  SocialData public-X adapter
src/static/             HTML, JavaScript, CSS and favicon
data-samples/           Explicit development sample
tests/                  Standard-library regression and HTTP tests
tools/check.py          Syntax checks
data/                   Private local SQLite files (ignored)
```


### Local Codex visible activity (Phase 4B)

Existing metadata-only connections stay metadata-only. In a confirmed BUILD
project, review and check the separate visible-activity consent, then select
**Authorize visible activity**. **Check visible activity** processes one bounded
pass. Project entry (15-second cooldown) and one startup sweep catch up only
sources with this additional consent. Disconnect revokes both scopes immediately.
No Codex activity is sent to AI prompts in this phase.

The replaceable reader supports indexed `state_5.sqlite` journals with matching
`session_meta` ID/repository and visible `response_item` messages. It retains exact
bounded user requests, assistant final/commentary reports, and allowlisted tool
invocation names. All are untrusted reports: a claim that tests passed is **not**
independent verification. Tool arguments/results, patches, attachments, reasoning
and encrypted reasoning are skipped without JSON-decoding their contents. Journal
bytes must be examined for framing; this is not full transcript ingestion.

SQLite migrations v7/v8/v9 add `connected_codex_checkpoints` and
`connected_codex_ingestion_status`. Evidence uses existing Connected Context
snapshots/items/links, separately from user memories and ACC conversation turns.
Excerpts retain source/thread/line, original event time, capture/check times and
consent revision. Checkpoint and evidence writes are atomic and compare-and-swap
fenced; revoked or superseded operations cannot publish. Old excerpts remain
stored but inaccessible through scoped retrieval after revocation. New explicit
consent rechecks the source under a new revision.

Each pass allows at most 8 changed journals, 128 frames per journal, 64 KiB per
normal frame, 2 MiB scanned per journal and 4,000 characters per retained text.
Long texts are omitted, never truncated. Oversized, malformed or unknown frames
are isolation boundaries: the current batch is discarded and no cursor may advance past them. Even a complete oversized
frame can conceal a repository-context transition.
Partial final frames wait for a later pass. Changed identities/truncation/checkpoint
anchor mismatches are rejected. Passes have a 5-second cooperative budget; startup
allows at most 20 projects / 30 seconds plus one bounded in-progress pass. There
is no background polling or external call. More backlog requires later entries
or checks. The index's immutable checkpoint can lag its WAL and is limited to
200 recent matching threads; catch-up is deliberately not exhaustive.

Known secret patterns, private paths, absolute local paths, email addresses and
credential-like strings cause the whole record to be omitted. Filtering cannot
guarantee detection of every private fact or unusual secret; only authorize a
trusted local source. Filesystem checks inherit Phase 4A's alias/volume restrictions
and trusted-local-filesystem/TOCTOU limitations. Journals are assumed append-only;
identity, header and cursor anchors detect common rewrites, not every adversarial
in-place edit. Formats are undocumented: known non-visible records are omitted;
unknown frame kinds block the journal rather than being interpreted. In-process locks coordinate server activity; SQLite revision/CAS
checks additionally reject stale writes. No cross-process read-cancellation or
hard OS I/O deadline is claimed. Diagnostics contain counts and fixed categories,
never excerpt text, paths, exception messages or raw payloads.


Phase 4B hardening (schema v8) versions the ingestion isolation policy. Existing
unversioned checkpoints restart from the header under the same explicit consent;
pre-fix Codex evidence is retained as history but excluded from scoped retrieval
until safely re-read into versioned evidence. Unsupported boundaries may block a
journal indefinitely; repeated checks never skip them. Malformed text in an
otherwise classified visible message (including an escaped lone Unicode surrogate)
is omitted without blocking valid neighbors. Quoted JSON/Python-style credential
assignments are rejected at extraction and database ingestion boundaries. Retrieval
streams until its eligible-item limit; revoked, obsolete-consent and quarantined
records cannot consume result slots. Startup's 20-project bound likewise applies
only after activity-consent filtering.


Phase 4B same-repository segments (schema v9): the first `session_meta` header
must identify the indexed journal and its approved repository. Additional complete
headers may begin a new segment only with a non-zero canonical UUID and the same
approved repository. Their IDs are source-declared labels, not independently
verified session ownership, ancestry, execution history or a proven fork relation.
Unknown/malformed/oversized frames and any repository change still block the batch.

New evidence preserves `thread_id` (the indexed journal), `segment_id`, the segment
header line/hash and the event line. Checkpoints atomically retain the active
segment's ID, header line, byte offset and hash. Resume re-reads and validates that
header before accepting more activity. The database also checks segment ordering,
repository association and event attribution within the revision-fenced write.
Schema v9 adds nullable segment metadata plus a state-version marker. Trusted v8
single-header checkpoints retain their offsets and derive their initial segment
without rewriting their rows; subsequent progress writes explicit segment state.
Partial or unknown checkpoint segment state fails closed. Existing revocation,
isolation-policy replay rules, privacy filters and exclusion from AI prompts are
unchanged. Existing authorized startup/project-entry capture triggers still apply
after deployment; review this patch before restarting a real authorized server.

Phase 4B ingestion diagnostics use the existing status-summary JSON; schema v9
and checkpoint behavior are unchanged. A pass retains at most 16 diagnostic
entries (plus an omitted-entry count); if the cap is reached, the last slot keeps
the latest failure. Entries contain only allowlisted stages/categories/exception
classes, an opaque source-scoped journal reference, structural line/byte positions,
bounded observed byte counts, and known envelope types or `unknown`. They contain
no paths, transcript excerpts, arbitrary frame labels, exception messages, command
arguments/results, or reasoning. Oversized frames still stop the batch at 64 KiB;
`at_least` denotes the bounded prefix read, not the complete frame size. Prefix
classification never traverses beyond that bound to find a type. Diagnostics do not
skip boundaries or advance a failed batch's checkpoint.

The database validates the diagnostic contract before revision-fenced status
persistence. Older aggregate-only summaries remain readable. Safe entries also
print in the server terminal after authorization checking; if status storage
itself fails, terminal entries identify that stage without exposing the original
exception message. Wrapped errors may retain a safe immediate cause class; this
is not a complete traceback. Diagnostics describe this pass, not an unlimited
error history. No new diagnostics exist for earlier runs until a separately
authorized restart or ingestion pass executes the updated code.

Structural journal rejections also reach the bounded ingestion diagnostics with
their fixed metadata category. Missing/unsafe files count as `unavailable`, invalid
metadata as `malformed`, unsupported layouts as `unsupported`, and oversized or
partial files keep their corresponding counters. Any such rejection keeps the
pass pending, including when valid neighboring journals were processed. No rejected
file is opened by the activity reader. Journal dispatch and ACC checkpoint writes
are outside the index-error translation boundary; authorization-check failures
retain their own diagnostic stage. An initial frame above 64 KiB is `oversized`,
even if its newline lies beyond the bounded prefix; an incomplete initial frame
within the size bound remains `partial_write`. These corrections add no schema
changes and do not skip rejected frames or advance their checkpoints.

The ingestion consent guard marks authorization failures separately from journal
filesystem errors. A filesystem `PermissionError` during the activity reader's
second open produces a sanitized `journal_access` / `io_error` entry under current
consent and leaves that journal's evidence/checkpoint unchanged. Revocation still
rejects the operation through the guard and atomic status/evidence revision checks;
pending diagnostics are not persisted or emitted after revocation wins.

Phase 4B bounded reader compatibility: journal reads now use an 8 KiB I/O buffer
and check consent/deadlines between bounded chunks. Logical byte offsets, rather
than the underlying prefetched file position, determine checkpoints and resume.
The frame acceptance limit remains 64 KiB including its newline, with the same
single overflow-detection byte. A raw-read ceiling also prevents buffered prefetch
past that frame boundary. Prefetched bytes do not advance the logical checkpoint.
Complete envelopes and payload discriminators may appear in any field order.
Structural validation checks nested object/array grammar, duplicate keys (including
escaped spellings), UTF-8 byte sequences and a bounded nesting depth without
decoding opaque private string values. Only bounded keys and approved visible
leaves are JSON-decoded. Malformed, ambiguous or unknown frames still block.

Diagnostics now label only complete, validated frames within the existing bound;
oversized or incomplete prefixes remain `unknown`, regardless of an early `type`
field. Known excluded records within 64 KiB can be traversed and checkpointed
without retaining their private values. Records larger than 64 KiB still stop the
batch: no oversized-tail draining or larger structural scan allowance is enabled.
The existing 2 MiB/128-frame pass bounds and five-second project deadline remain.
A proposed future 1 MiB excluded-frame scan ceiling requires separate approval,
implementation and security review; it would traverse additional private bytes,
even though values would remain undecoded and unretained. It is not active here.

The larger-record experiment lives only in `tests/codex_large_frame_prototype.py`.
ACC has no import, endpoint, environment switch or selector for it. It is disabled
unless a test explicitly opts in, accepts only `io.BytesIO`, and defaults to the
ordinary 64 KiB limit even after opt-in. Synthetic tests alone supply the provisional
1 MiB frame bound (including LF). No real journal has been evaluated with it.

The experiment validates complete single-line JSON, duplicate keys at every
object level, escaped key aliases, UTF-8/escape framing, discriminator ordering
and a narrow excluded-type/field allowlist. Supported pairs are `response_item`
with `reasoning`, `function_call_output` or `custom_tool_call_output`, and `event_msg`
with `agent_reasoning` or `token_count`. Unknown shapes, repository-control frames,
non-excluded types, incomplete writes and malformed frames cannot produce a
receipt. Output consists only of offsets and known structural type labels; it
contains no payload, arbitrary labels, private identifiers or payload fingerprints.
Opaque values are never JSON-decoded or collected into a JSON tree. Bounded keys
and the two structural discriminators are the only decoded tokens. Rejection
rewinds the in-memory cursor; a receipt is not authorization to persist progress.

Synthetic quotas are 8 KiB chunks, at most 1 MiB fetched per attempted frame with
no overflow read, 2 MiB actual fetches per shared pass (including rereads), 24
container levels, 128 keys per object, 1024 keys and 8192 value tokens per pass,
128-byte captured structural tokens, and a four-MiB lexical-work counter. Scanning
checks the existing five-second wall budget and an additional two-second thread
CPU budget. Counters are checked on every operation; clocks are checked between
bounded work quanta and before/after each consent check and chunk refill. Timing
budgets belong to their creating Thread object because thread CPU clocks have
different baselines. Cross-thread checks, reads, scans and persistence handoffs
reject with `thread_mismatch` before invoking consent or mutating the budget.
The object identity prevents recycled numeric thread IDs from restoring access;
this is not a transferable or thread-safe shared budget. A worker must construct
and use its own budget for its own pass. Same-thread pass-wide accounting and
pre-read byte allowances remain unchanged. Timing
is cooperative, not hard preemption of a blocking authorization callback. A real
adapter would require budget-aware authorization I/O and all production filesystem
identity/reparse/source checks; this memory-only prototype does not implement it.

The synthetic journal harness now uses the same pass budget for ordinary/control
frame syntax validation, large-frame traversal, initial and resumed headers,
cursor-anchor verification and final result assembly. Every read/readline request
is capped by the remaining byte allowance before fetching; probes, prefetch and
validation rereads all count. Ordinary frames retain the 64 KiB ceiling and are
structurally scanned without decoding excluded values before classification.
Forced deadline checks follow bounded parsing/extraction and consent callbacks,
precede batch return, and precede the synthetic atomic persistence handoff.
Expired batches cannot be handed to the writer by the harness. Deterministic
tests demonstrate that a blocked authorization callback cannot be interrupted:
only after it returns can elapsed time be detected and the batch rejected. Nor
does this add a preemptive deadline to SQLite's atomic writer. A real adapter
still needs separately reviewed, bounded I/O; this is not a production guarantee.

The separate synthetic journal harness exercises production segment validation,
revision-fenced database writes, project isolation, stale-operation rejection,
atomic rollback and checkpoint replay. Its immutable memory fixtures are not a
replacement for a secure filesystem adapter. Memory measurements exclude the
already-created fixture and interpreter: the scanner retains only chunks and
bounded structural state. These experiments do not classify the previously seen
live oversized frames, prove their eligibility, enable larger real-data reads or
change production checkpoints/schema. A real-source adapter, larger-read policy
and explicitly bounded read-only evaluation need separate approval and review;
live ingestion and checkpoint writes require separate authorization afterward.

### Prepared one-journal structural shadow adapter (not activated)

`tools/codex_structural_shadow.py` contains `OneJournalShadow` and `ShadowTarget`.
It is a separate opt-in diagnostic with no production import, command-line live
runner, endpoint, startup hook or database initialization. Nothing runs on import.
Preparing this adapter is NOT permission to inspect actual Codex journals.

A trusted, separately approved caller supplies an existing consent accessor, a
confirmed BUILD project, one private journal path and its stored opaque diagnostic
reference/line/offset/authorization revision. The adapter requires current visible-
activity consent and a matching stored `frame_read/oversized` diagnostic for that
project/revision. It never searches the journal tree or opens the Codex index.
One object permits one attempt, including failures. `run(approved=True, publish=...)`
is necessary but is not a substitute for human authorization of real data access.

Only that journal is opened, read-only. Existing local-volume, canonical-path,
symlink/reparse/hard-link and path/fd identity protections are reused. Directory
identities and the file identity, size and mtime are rechecked. Windows lstat and
fstat ctime differ on supported Python versions, so the portable checks match the
production adapter rather than comparing those incompatible ctime values.
The prefix is validated from the initial header to the selected byte offset;
each prefix frame retains the 64 KiB ceiling and a shared structural-work budget.
Session identities and repository transitions are checked without extracting
messages. Nothing is trusted merely because a path or offset was supplied.

The hard allowance is at most 1 MiB of TOTAL journal reads, including the prefix
headers and target LF. This is stricter than allowing a 1 MiB target plus headers:
a target near 1 MiB may be rejected because the validated prefix consumed quota.
No rereads, sentinel reads or prefetch into the next frame are allowed. Exact LF
stopping currently uses byte-sized OS reads, with 8 KiB scanner chunks. This can
be slower than buffered ingestion and may hit the five-second wall/two-second
CPU budget before 1 MiB. Quota tests freeze clocks to test byte boundaries; real-
clock synthetic tests separately report completion or an explicit budget rejection.
The 1 MiB ceiling is an upper bound, not a promise to traverse every such frame.

The selected frame's private values are never JSON-decoded or captured as a tree.
Only the reviewed structural grammar/type allowlist can produce a classification.
Unknown, ambiguous, malformed, duplicate-key, unterminated or over-budget records
produce a fixed `ShadowRejected` category and no partial classification. Success
supplies only outcome, known frame/type labels, bounded byte/prefix counts and
`persisted: false` to a trusted local sink. No paths, UUIDs, opaque source references,
payload fingerprints or raw text are returned. There are no evidence/checkpoint/
status writes and no AI calls. Original evidence is not copied or saved.

Synthetic diagnostic refinement splits structural rejection into three fixed
categories: `unsupported_envelope_field` for an unallowlisted outer member,
`unsupported_payload_field` for an unallowlisted payload member (including a
known member that is invalid for the declared excluded subtype), and
`unsupported_container_shape` when the envelope or payload is not an object.
These are first-encountered rejection hints, not successful classifications or
proof of otherwise valid JSON. An early unexpected field can precede an unread
duplicate, malformed suffix or other error; field order can therefore change
the rejection hint. Syntax/duplicate/depth/budget errors encountered first keep
their existing categories. Nested opaque value containers remain subject to the
same grammar and limits. No private member names, values, paths or identifiers
are attached to these categories. The legacy `unsupported_shape` wrapper category
remains allowlisted for compatibility. The accepted shapes, production 64 KiB
limit, consent fencing and no-persistence behavior are unchanged. This refinement
has synthetic coverage only and does not explain the previously rejected real
frame or authorize another live read.

Consent checks bracket each read chunk under ACC's existing database-keyed fence;
final publication uses the same fence. This ordering applies ONLY in the same
process as consent mutation. A separate shell process while ACC is running is NOT
a supported live runner and would not share that fence. The supplied result sink
must be local, bounded, and must not mutate consent or persist/send evidence.
Blocking filesystem/consent I/O cannot be preempted; detected time expiry rejects
the result. The budget is checked immediately before handing the report to the
trusted sink, not enforced preemptively during that sink's execution. Identity
checks reduce but cannot eliminate malicious
filesystem change-and-restore races by another process with the same OS privileges.
Read-only opening may update OS-managed access times; no application writes or
content changes are performed.
Undocumented Codex formats and positively classified exclusions remain unverified
against real journals. Production ingestion still stops at 64 KiB.

Before any real use: independently review this adapter; obtain explicit approval
for ONE selected current diagnostic, its authorized repository/project and pinned
revision, up to 1 MiB total structural traversal, prefix-only repository checks,
no persistence/ingestion, and sanitized local output. Approval must also settle
the execution host: use the existing authorization process, or separately approve
a stopped-server, sole-process read-only runner. No such runner is enabled here.
If target selection is ambiguous or the execution/fencing premise cannot be
established, stop without reading a journal. This preparation does not authorize
live database/index inspection, server interaction, real journals or a shadow run.
