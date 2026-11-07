# Conversation-first TODAY — milestone history

## November 3 status reconciliation

The November 2 milestone and 37-argument launch correction were activated locally
on November 3 for native-later at localhost:8012. The founder subsequently confirmed
audible browser speech and section highlighting, and reported clutter, missing
visible reply entry and broken scrolling. Older preparation-only/36-argument
statements below are historical, not the current runtime status.

The separately approved November 3 conversation-first presentation and scroll fix
are now **code-only, not activated**. See [implementation, focused evidence and
activation boundary](today-conversation-ux-2026-11-03.md). No live restart or receipt
installation is authorized by that report; its new experience is not founder-tested.

## November 2 readiness corrections — current implementation

This section supersedes the earlier UI and goal-recognition descriptions below.
The approved marketing decision, accessible Notion engineering standard and ACC
root vision were reread. The full engineering playbook remains unavailable and
was not read.

TODAY initially shows Speak to me, not a preloaded task checklist. Activation
reveals the three headings/bullet sections and mounts the existing conversation.
Browser speech is an optional, unchecked local-voice prototype behind an injectable
playback adapter. Text works independently; playback errors also fall back to text.
Existing utterance callbacks still control section highlighting. No provider was
selected, added or called. Manual briefing refresh stops playback first.

Undo completion requires the exact receipt/revision, confirmation and a reason.
It appends a revoke review retaining the original completion, timestamp and task;
the task becomes eligible again. Fresh confirmed re-completion appends another
review. Delayed stale completion/undo requests cannot overwrite newer state.
Correction history stays visible after re-completion; the underlying ledger is
append-only, with existing bounded review/display retrieval.

Paused conversations reject marketing openings without adding a turn. History's
existing Continue writing process must resume them first. Sprint recognition
supports several explicit duration/goal forms and ordered corrections/cancellation,
using user turns only. Repeating the same explicit goal does not reset its completed
objective task. This remains a conservative parser over the latest 100 user turns,
not unrestricted natural-language understanding or a separate goal store.

Prioritization and the real native snapshot reuse the same owner-bound project
bridge's accepted reviewed wording. Source read scope, revision, project and active
authorization are checked; missing/expired/revoked/wrong-owner context is excluded.
No external source content is fetched for this lookup. Reviews remain planning
direction, not completed external actions or independently verified findings.

A successful conversation mutation returns its original response even if the
subsequent briefing refresh or refresh-error notice fails. No automatic resend is
introduced; stale task controls are disabled until a successful briefing refresh.

Focused verification for these corrections: **9 Python and 9 JavaScript tests
passed**, including fresh-process correction persistence, stale/cross-owner
refusals, paused/resumed opening, source authorization/revocation, real snapshot
assembly, the gated loopback undo route, simulated UI activation/adapter failure,
and successful-save/failed-refresh behavior. Only disposable synthetic owners and
mocked UI/voice adapters were used. The HTTP test needed permission for Windows
loopback access; it never contacted the running founder app. Earlier broad suites
were not rerun. Real browser rendering, audible voice, microphone transcription,
live source bindings and founder workflow acceptance remain unverified this pass.

Activation is still off. No live receipt, permission, database, launcher or launch
contract was changed, and ACC was not restarted. The existing **36-argument**
launcher limit remains. Its proper exact verified contract must be resolved in a
separate activation review, followed by reviewed code pins/versioned receipts and
explicit approval for a guarded restart; the limit must not be bypassed.

## Earlier implementation and verification record

Source: [founder-approved product decision](https://app.notion.com/p/40c8dd86df1b81f7a6ccdbff0ee283df), read November 2, 2026. The page describes a screenshot concept but contains no actual screenshot asset. Existing ACC layout is retained; exact visual matching remains unverified.

## Implemented slice

The opt-in `today_marketing` owner-handler capability replaces the native TODAY
entry with three pending priorities, a written briefing, Speak to me, stop/replay,
completion receipts and an inline existing Brain Dump conversation. Where we are
and its reviewed project contributions remain accessible and unchanged.

The ranking uses the selected owner's explicit marketing goal, accepted first-party
TODAY tasks, actual saved drafts, recent user-authored thoughts and recorded
completions. Missing evidence produces honest starting steps. It does not use
another owner, infer publication, invent people/replies, or contact external sources.
External Notion/X sources are not fetched on opening TODAY. Existing authorized
source retrieval remains in the existing foreground conversation path.

An explicit phrase such as “My 60-day marketing goal is …” or “My 90-day marketing
objective is …” is recognized from saved user turns, not assistant statements.
This small deterministic parser does not yet understand every natural paraphrase.
The latest 100 user messages are searched and the limit is displayed. The choice
is not inferred when missing or outside that window. Existing global goals outside
these records are not silently imported or treated as confirmed marketing goals.

Completion requires the displayed task ID, exact words, context digest and explicit
confirmation. It appends an owner-local `progress` contribution and matching review
in `today-marketing-<owner>`, reusing existing project-context tables and permissions.
The receipt contains exact task, owner, timestamp, confirmation and source. It is
labelled `user_reported_completion`, not verified external execution. No schema
migration is needed. Existing business approvals and TODAY business-action records
are neither overwritten nor relabelled. Repeated delivery returns the existing
receipt; conflicting wording/stale context is refused. All completion identities
are checked, independently of the 20-receipt display bound, to suppress duplicates.

Speak to me resumes the latest native conversation (or creates one only if none
exists), saves a contextual local assistant opening and shows the same priorities
alongside it. Identical opening requests do not append duplicate turns. This opening
is an honest deterministic local template, not a newly generated model response.
Unanswered/busy conversations are refused rather than implicitly recovered.
The next native AI snapshot includes the same planning state and recent confirmed
progress. It requires the existing native-memory authorization, keeps the existing
request-size and ticket/hash boundaries, and makes no provider call on page open.

## Speech and text

User click starts browser speech synthesis using an available **local** voice.
Each priority is a separate utterance; real start/end callbacks highlight its
written section. This is section synchronization, not guessed word timing.
Stop, replay, stale callbacks, unavailable voices and failure to start are handled.
Unsupported/blocked speech retains the complete written briefing and conversation.
No audio autoplays on page load and no new paid voice provider is introduced.

The inline conversation reuses ACC's existing microphone capture, recovery draft,
permission interaction, review-before-Send and text fallback. Browser recognition
may use the browser vendor's service, as disclosed; it is not claimed to be fully
offline. No real microphone permission was granted during automated verification.
Local speech availability was observed in the preview, but audible playback and
real microphone transcription are **not founder/device accepted** yet.

## Verification

Seven new Python cases passed across focused runs: three-item/goal grounding,
completion fidelity/idempotency/isolation, stale/permission refusal, retained project
reviews and cross-conversation state, real native request-snapshot assembly, and
receipt retrieval by a fresh Python process, and actual HTTP feature/origin/owner
gates. Two speech-controller tests passed
for section callbacks, stop/stale events and local-only/text fallback.

The separate synthetic browser preview exercised explicit owner selection, three
priorities, contextual opening, Mark as done, goal entry through the original
composer, automatic briefing refresh and page refresh persistence. The live app's
non-sensitive `/api/config` responded; global offline mode was not interpreted as
proof that its separately controlled subscription runtime is unavailable. No live
conversation, completion, model request, permission or runtime configuration was
changed. The full accepted suites were not repeated.

## Activation still required

Default capability is **off**. `make_owner_handler(..., today_marketing=True)` and
the prepared `private_acc.py serve-owners --today-marketing` flag enable the slice.
Existing native_write and project_context_write scopes/storage must already exist.
Model follow-up additionally requires the existing authorized native-memory scope.
No scope or allowance is granted by the new flag.

Do not run the new flag against the current sealed launcher blindly. Changed code
requires reviewed code pins/receipt copies and a compatible exact service-identity
launch contract for the added argument, then one founder-approved guarded restart.
No live receipts, launcher policy, service or database was changed in this task.
No production migration, hosting, publishing, X OAuth or provider permission is
part of this milestone. Fresh raw SQL/fixture initialization is test-only.

## One founder acceptance exercise after approved activation

Open TODAY in native-later. Click Speak to me: hear the contextual introduction and
watch each of the three written sections become active as it is spoken. Say or type
“My 60-day marketing goal is …” through the existing conversation and Send. Confirm
the objective/briefing updates. Perform one suggested step and click Mark as done.
Refresh, then return/start another conversation and ask “What did I finish, and
what should I do next?” Confirm ACC names the exact recorded completion without
assuming an X action, does not re-list it as pending, and retains Where we are.
If speech is unavailable, verify the visible fallback and record voice as blocked;
that does not count as successful audible voice acceptance. A later guarded restart
must retain the same receipt; the fresh-process synthetic test already covers the
underlying durable storage boundary without restarting the founder's app.
