# TODAY conversation-first UX — code prepared, not activated

## Sources and current evidence

Read the November 3 [approved UX specification](https://app.notion.com/p/40d8dd86df1b81928d3bfdb450ec8362),
[conversation-first marketing decision](https://app.notion.com/p/40c8dd86df1b81f7a6ccdbff0ee283df),
[ACC root](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300),
[accessible engineering standard](https://app.notion.com/p/40c8dd86df1b81969047c65b92f8f405),
[Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6),
and [ClimbX observations](https://app.notion.com/p/40b8dd86df1b80d29b12cc75621ba9e8).
The checklist is an older snapshot, reconciled with the November 3 activation
record and founder observations: the existing milestone is active for native-later
at localhost:8012; browser read-aloud and section highlighting are founder-observed.
That does not establish microphone or new UX acceptance.

The full ACC_AI_Assisted_Engineering_Playbook_Nov_2_2026.md is unavailable locally
and was not read. The standalone marketing/writing project-source Markdown files
were also not found locally or as standalone results in the connected Notion
search. Their relevant authentic-content/source hierarchy is available in the
root and marketing decision; those accessible principles were used. No competitor
internal capability, engagement quota or marketing claim was imported as fact.

## Changes and preserved contracts

The initial view now has one calm invitation, Speak to me and a clear Type to me
entry. Both explicitly open the same existing marketing/native conversation. No
request, thread, speech or microphone capture starts from mounting this view.
Type to me focuses the real composer; its existing microphone, transcript review,
draft recovery, Send, pause/resume, approvals and Codex tools remain the original
controller. Let's work on that inserts the exact existing task into an empty
composer for review, without sending or overwriting an existing draft.

The presentation selects only from the existing engine's eligible priorities.
It shows up to three evidenced tasks, or one honest starting question/action for
sparse context. It does not add a memory store, onboarding flow or ranking engine.
Missing 60/90-day goals become an optional invitation; technical lookup bounds,
source authorization status and reasons remain in accessible details. Existing
task identity, exact wording, context digest, completion/undo endpoints and ledger
remain unchanged. The contextual local opening uses the same briefing text as
the screen. Earlier saved openings remain intact; they are not rewritten.

Browser TTS reuses the existing injectable playback adapter and actual utterance
start/end callbacks. Read-aloud is a setting, initially enabled for the explicitly
chosen Speak to me action; Type to me never starts it. No audio auto-starts on
page load. Stop, replay, text fallback and stopping speech on composer interaction
are functional. Local voice selection remains provisional; no voice provider or
automatic microphone capture was added. Privacy disclosure stays accessible.

Reproduced scrolling cause: the nested native chat triggered global body/shell
overflow locks, but the original height rules expected a direct main > chat
layout. At 640x900 the composer bottom was 1787px while both containers were
overflow:hidden; wheel input left scrollY=0. The new stylesheet scopes ordinary
document scrolling to the new TODAY wrapper. Standalone chat and other pages keep
their existing rules. Focus moves to the briefing once on activation; playback
callbacks never force scroll. The embedded conversation uses the document scroll
instead of a trapped nested feed; context tools remain in normal flow.

## Focused verification

Five new Python checks passed (only this slice, synthetic owners):

- Sparse context: one honest step; no forced goal prerequisite or three slots.
- Returning presentation: exact eligible task IDs/wording, up to three cards,
  completion suppression, remembered confirmation and separate owner state.
- Durable local opening matches the written briefing; repeated activation uses
  the same conversation and does not duplicate that opening.
- Paused opening refuses without inserting a turn.
- Actual loopback HTTP: server capability/assets require the existing feature
  flag, history owner receives no UX capability, invalid manifest is refused.

Changed Python/JavaScript files passed syntax checks. No accepted broad suites
were repeated. One fixture test initially used the wrong pause method; corrected
to the existing set_brain_dump_paused API before the passing run.

Browser fixtures used the actual ACC shell, native composer, marketing endpoints
and disposable owner databases, with offline_runtime preventing model providers.
The test-only controllable synth used the existing createPlayback adapter;
utterance callbacks, not timing guesses, activated the written section.

| Check | Observed result |
| --- | --- |
| 640x900 and 1440x900 entry | No task dump; keyboard Tab reaches Type to me; no horizontal content overflow |
| Legacy 640x900 scroll reproduction | body/shell locked; wheel left scrollY at 0 with offscreen composer |
| New narrow scroll during callbacks | body auto / shell visible; active section retained while wheel moved scrollY 1468 to 568 |
| Desktop during/after playback | active section during wheel scroll; Stop clears highlight; PageDown continues document scroll |
| Initial scroll | Keyboard/wheel move the document at narrow and normal widths when content exceeds viewport |
| Text entry / Let's talk it through | Existing conversation-text receives focus; same saved conversation; no speech on Type to me |
| Let's work on that | Exact task becomes an editable unsent draft; no model or automatic send |
| Send / refresh | Exact synthetic message durably saved by original route and briefing updates from it |
| Completion / correction | Confirmed receipt shown; missing correction reason refused; correction retained after refresh; unsent draft retained |
| Forced refresh failure after successful Send | One saved user turn, cleared submitted draft, no resend, explicit saved notice; stale done/undo controls disabled |
| Forced speech adapter failure | Written briefing and focused composer remain usable; no highlighted phantom section |

Synthetic screenshots: today-conversation-desktop.png and
today-conversation-narrow.png. These are implementation evidence, not founder
acceptance. Device audio is unavailable in the test browser; actual microphone
permission/transcription, touch input, screen-reader behavior and live AI reply
quality were not tested. Founder speech/highlight acceptance applies to the
previous active version, not this presentation.

## Exact file scope

- src/owner_routes.py — server-version capability and new static asset routes.
- src/today_marketing.py — evidence-calibrated presentation and matching opening.
- src/static/app.js — capability-gated mount and pending/playback route guards.
- src/static/today-conversation.js — new presentation reusing existing controllers.
- src/static/today-conversation.css — scoped layout, highlight and scrolling fix.
- tools/preview_today_marketing.py — bounded offline preview/fixture routes only.
- tests/test_today_conversation_ux.py — five focused synthetic checks.
- tests/fixtures/today_conversation_browser.js — test-only controlled speech and
  failure cases; not served by production owner routes.
- docs/today-marketing-first-milestone.md — historical status reconciliation/link.
- docs/today-conversation-ux-2026-11-03.md — this evidence and activation boundary.
- docs/today-conversation-desktop.png; docs/today-conversation-narrow.png — synthetic screenshots.

## Activation boundary and one founder exercise

No live database, schema, grant, receipt, manifest, policy, launch contract, process
or allowance was changed or inspected. No private conversation was opened. No
paid calls, deployment, merge or live restart occurred. Only disposable synthetic
preview processes were started/stopped.

The running old Python process does not advertise today_conversation_ux=1, so a
frontend refresh alone cannot select this new presentation. Its stylesheet is
loaded only by the new module. The code map includes both new assets. Changed
code invalidates the prior activation bundle's application pins; do not reuse or
silently reseal it. A separate reviewed preservation/code-pin/receipt/binding
preparation and explicit guarded restart approval are required. The existing
37-argument contract and --today-marketing remain unchanged; no new launcher
argument, broader scope or renewed expired grant is needed for this UX.

After separately approved activation: at a 640px-wide TODAY window, click Speak
to me, read/listen while scrolling and watch the active section; choose Let's work
on that, edit/send one genuine thought through the same composer (or explicitly
start its microphone), confirm only work actually done, correct one mistaken
completion with a reason, then refresh and verify the conversation/progress and
Where we are access remain. Repeat the scroll at normal desktop width. Record
voice/microphone outcomes honestly; this exercise has not been founder-tested.
