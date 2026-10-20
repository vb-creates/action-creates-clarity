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
