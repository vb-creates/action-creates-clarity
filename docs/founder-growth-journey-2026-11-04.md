# Founder onboarding and growth journey — November 4, 2026

> Later November 4: onboarding and saved state are preserved. The compact TODAY
> presentation is now running in the same 8023 preview. See
> [the compact TODAY report](today-compact-preview-2026-11-04.md) for the current
> process, screenshots and focused evidence. The report below records the earlier
> growth-journey implementation, not the latest runtime PID or visual layout.

## Running preview

Open **http://127.0.0.1:8023/onboarding** in your normal browser, using the exact
numeric host. This is the existing integrated founder preview, now running the
manual journey. Final preview process: **24952**, `C:\Python314\python.exe`.
The first browser claims the isolated session; continue in that same browser.
The agent did not claim the founder's session or seed it with synthetic answers.

The isolated storage directory is unchanged:

`C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0\.tmp\founder-onboarding-dcd0ae1b34484cf29ccd62f0df317727`

The preview resumed its four original isolated stores. The restart checked the
exact process arguments and held Windows process identity, protected directory,
receipt paths, all four database pins/checksums, no thinking/finalizing native
turns, and unchanged token-file metadata. No credential file contents were read.
This supervised preview restart is not a lossless production cutover mechanism.
Port 8012, the four real databases, production receipts, hooks/MCP bindings,
approvals, source grants, usage allowances and sealed activation proposals were
not changed or used by this task.

The final `/health` returned HTTP 200, `manual_journey: true`,
`oauth_configured: false`, `live_databases_used: false`. It contains no user data.

## Functional journey

1. Manual welcome; no X login required or offered in this runtime.
2. Editable preferred name; no claim that X supplied it.
3. All seven exact approved goals are multi-select, with a free-text alternative.
4. Twelve approved searchable interest categories, custom interests, maximum
   three selections. The prior screenshot's short descriptions were unavailable;
   category descriptions were not invented.
5. Relevant curated local creator examples, reasons, public reference links,
   selection/deselection, manual handles and skipping. Recommendations change
   with the supplied goals and interests. This is editorial matching, not X
   discovery, verified profiles or evidence of a following relationship.
6. A 60/90-day Growth Plan with Light/Modest/Hardcore defaults, editable content
   and DM target ranges and business-development minutes. Minutes are explicitly
   separate from total daily time. DM numbers are optional aspirations, never
   sending quotas; zero is permitted. Nothing posts, follows, likes or messages.
7. Optional context supplied as text/resource references. Actual uploads and
   resource fetching are not implemented.
8. Review and confirm, then enter the existing TODAY / Speak to me interface.

The approved TODAY layout and its existing conversation composer, optional
browser speech/highlighting adapter, completion ledger and correction controls
are reused. One native onboarding conversation receives a readable confirmation
of the selected context; assistant diagnostic markers support retry deduplication.
There is no second chatbot. The local briefing is deterministic and grounded in
confirmed context; no live model or connected-X awareness is claimed.

Explicitly starting Speak to me saves that day's three commitments and presents
up to three pending priorities: daily business work, a useful content draft and
an authentic public conversation. Business work is included even before an idea
is chosen. Prior confirmed completions, unfinished work, recent notes/decisions
and the latest native thought affect the briefing. The existing conversation's
60/90-day corrections are respected; a mismatch with the saved pace plan is
disclosed until the founder edits the plan.

Manual completion uses the existing exact-task, timestamped owner-bound receipt
and undo appends a correction; history is retained. External publication, sent
DMs, customer demand and revenue remain unknown. The journey details show actual
IST day/week, saved plan, pending/confirmed activities, notes/decisions and honest
milestone evidence. Plan edits preserve original activity wording and receipts;
the revised plan guides new days. New sessions do not reset the stored history.

## Isolation and persistence

The manual runtime's process-local guard refuses any credential-vault access,
external DNS/connects and subprocess/model execution. SQLite opens are restricted
to the exact eight declared isolated source/backup files. Windows protected
directory checks and original owner receipt verification remain in effect.
Resuming accepts only an exact protected `founder-onboarding-<32 hex>` directory
under the worktree's `.tmp`, with four matching isolated receipt identities.

New manual drafts, confirmed profile revisions, day commitments and notes use
the existing owner-scoped contribution tables; no schema migration is added.
Confirmed context also uses the native conversation path and pause protection.
Stable request IDs and optimistic revisions reject conflicts and recover retries.
Browser drafts are retained in the same tab's session storage after save failures.

The old OAuth implementation (`oauth.py`) is untouched. Prior token files were
left in place. Old unconfirmed answers stored only in that credential vault are
intentionally not imported. No authenticated X identity or X records were
retrieved. The manual runtime refuses the former paid-read command-line flag.

When a future restart of this preview is separately authorized, stop only the
verified isolated 8023 process, then resume the same folder, from the repository:

```powershell
python -B -m tools.founder_onboarding.runtime --resume 'C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0\.tmp\founder-onboarding-dcd0ae1b34484cf29ccd62f0df317727'
```

Do not run a second instance on 8023. Omitting `--resume` creates a different
empty isolated session. Neither command activates anything on 8012.

## Focused verification

`python -B -m unittest tests.test_founder_growth -v`: **9 tests passed**.

- Manual/no-X path, exact multi-select goals and interest bounds.
- Recommendation changes and honest local provenance.
- 60-day Modest plan reaches the original briefing; 45-minute business work,
  durable original completion receipt and append-only correction.
- Notes save once on retry; stale briefing completion is refused.
- Editing to 90-day Light preserves history; synthetic next day uses 30 minutes.
- Restart resumes the same owner context/progress without credential reads.
- Cross-owner and cross-directory receipt access is refused.
- Native conversational duration correction overrides the original objective.
- Failed confirmation bookkeeping retries without duplicate messages; paused
  conversations cannot receive a new confirmation without the existing resume.

An additional disposable audit-boundary probe refused synthetic `.dpapi` reads,
external DNS even inside an X transport context, and subprocess creation before
access. Three changed browser scripts passed `node --check`.

Browser testing used only a separate disposable fixture on 8024, with synthetic
name, answers and activity. Verified the complete eight-stage journey, three-goal
selection, search/three-interest limit, changing creator recommendations, 60-day
Modest targets, optional context/review, existing TODAY handoff, single composer,
three activity cards, completion/undo/reconfirmation, note saving, reload and a
real isolated fixture process restart with saved progress retained. Narrow
640px viewport had document clientWidth/scrollWidth 625/625; desktop measurement
was 1425/1425. No horizontal overflow was observed in these checks.
The temporary browser fixture was stopped after verification; the founder
preview on 8023 remains running.

The controlled browser reported no available local speech voice and displayed
the existing readable fallback. Device audio, actual highlighting during audio
and microphone recognition remain founder-browser checks; their prior existing
implementation is preserved. Full live AI conversation is unavailable by design.
The founder has not accepted this new journey yet. No broad suites were run.

The production application map remains the same 99 files, SHA-256:
`56244e7a9a3acc8e23c5a7b9f3aa762056c882e217cc232b024a4f9d2a75e4e0`.
No production activation hashes or permission artifacts required resealing.

## Changed files

- `tools/founder_onboarding/runtime.py`: isolated manual mode, resumable exact
  protected stores, credential/network refusal and owner-scoped journey routes.
- `tools/founder_onboarding/growth.py` (new): approved catalogue/validation,
  persistent context/revisions, offline TODAY adapter, day/progress/notes.
- `tools/founder_onboarding/static/onboarding.js` and `onboarding.css`: eight-stage
  manual journey in the existing visual direction.
- `tools/founder_onboarding/static/handoff.js`: same native app handoff and
  corrected preferred-name/avatar selector.
- `tools/founder_onboarding/static/journey.js` and `journey.css` (new): contextual
  continuity details, notes and prominent original completion buttons.
- `tools/founder_onboarding/browser_fixture.py` (new): disposable synthetic browser
  harness for this same implementation.
- `tests/test_founder_growth.py` (new): the focused nine tests above.
- `docs/founder-onboarding-x-preview.md`: historical OAuth document status banner.
- This report, `docs/founder-growth-browser-2026-11-04.json` and synthetic preview
  screenshots: implementation evidence, no private records.

## Sources and limits

Read the founder's supplied November 4 implementation request, existing
onboarding evidence/code and accessible Notion sources:

- [Conversation-first marketing/product decision, including November 4 onboarding](https://app.notion.com/p/40c8dd86df1b81f7a6ccdbff0ee283df)
- [TODAY UX specification and founder review](https://app.notion.com/p/40d8dd86df1b81928d3bfdb450ec8362)
- [Engineering & Codex Prompting Standard](https://app.notion.com/p/40c8dd86df1b81969047c65b92f8f405)
- [Root vision](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300)
- [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6)
- [Relevant ClimbX research](https://app.notion.com/p/40b8dd86df1b80d29b12cc75621ba9e8)

The accessible launch checklist contains older status; this task's isolated
preview evidence does not constitute production acceptance or activation. The
full ACC engineering playbook is not installed locally and was not read.

## Founder acceptance exercise

Open 8023/onboarding in your normal browser. Choose several goals, three
interests and a 60-day Modest plan; confirm and activate Speak to me. Check that
the plan and 45-minute business work make sense, mark one genuinely completed
activity, undo a mistaken mark, save a real note, then reload. Confirm the note,
remaining work and correction survive, and try your browser's optional voice.
Use Edit my direction to revise the plan without erasing your history.

No new credential, spending or production restart approval is needed for this
manual isolated founder test. Device microphone permission, if requested, is
the founder's explicit browser choice.
