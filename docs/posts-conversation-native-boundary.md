# Conversation-native POSTS — implementation and shared boundary

> Historical October 22 boundary report. Its daily-FK blocker was resolved on October 24
> with additive conversation-backed POSTS tables (no legacy-table rewrite).
> See [current storage implementation and verification](posts-native-storage-verification.md).
> The disabled-generation and proposed-contract passages below describe the earlier state.

October 22, 2026. Implemented only in the existing codex/acc-posts-phase4b-integration
worktree; baseline f066bbc8961a936ebc728a3068374937ad1fe1b8. No commit.

## Implemented product path

Posts opens Your Writing Voice with saved-conversation metadata, most recently updated first,
and a choice of another conversation. Existing daily-session writing is still available in the
same workspace. The three-format layout and Drafts & History remain. No new entry harness
was added. The earlier technical preparation harness is retained unchanged.

The source adapter queries only this application's own conversation_sessions/conversation_turns.
It recognizes the existing optional brain_dump_threads version=2 marker, enforces the independent
daily_brain_dump/project-null boundary, and never opens the separate Brain Dump database.
It does not copy, finalize or rewrite a source, create a dummy daily session, scan journals, retrieve
broad history/memory, or call a model. The catalog contains IDs/titles/times, not transcripts.
After separate content permission, the selected source returns exact USER message IDs, conversation
IDs, sequence, timestamp, input method and text. Assistant suggestions are excluded from writing
evidence. Source records are never updated by this adapter.

Existing integrated daily conversations have a Write from this Brain Dump link. Native V2 UI
remains in its own worktree: its equivalent action is a separate boundary (below). V2 sources are
not linked through the older daily-plan conversation screen.

## Four permissions

1. Source retention/remembering remains owned by Brain Dump. POSTS does not change it.
2. Content permission is a separate per-conversation, revisioned opt-in in
   posts_conversation_authorizations. No default grant from remembered, BUILD, connected or
   daily-session permissions. It binds the current user-message hash. New/changed user messages
   require renewal. Revocation hides the writing source without deleting its original messages.
3. Cross-session style reuse requires explicit review/opt-in in posts_voice_preferences.
   Only the reviewed editable text and its source authorization identity/hash are saved.
   It can be viewed, corrected, replaced or reset. Revoking/renewing its source clears the old
   preference; changed user messages make the old preference unusable.
4. External AI consent is NOT granted by any of those operations. This new path never sends
   data to a provider. The existing daily-session generator's explicit source/guidance consent
   remains unchanged.

Temporary guidance is deterministic, local observation: a few verbatim language examples with
source IDs/times, median sentence-fragment length, repeated 2–3 word phrases across distinct
user messages when actually present, and exploratory wording/question markers. It does not infer
a personality, certify events/decisions, force a creator style or pretend spoken and written language
are identical. Absence of recurring phrasing is reported honestly. Corrections let the user choose
deliberate written preferences, but no automatic learning from edits or published status occurs.
Approved draft/writing-sample feedback calibration is NOT implemented.

The new feature-local tables are additive; PRAGMA user_version remains 9. Existing writing tables,
provider service, processing prompt, duplicate/reopen controller and accepted draft URLs are unchanged.
The existing export includes reviewed preference state. No full conversation history is silently added
to the export or provider payload. Preferences are not yet automatically applied to the legacy generator.

## Genuine shared-storage blocker — not implemented

Independent Brain Dump V2 threads explicitly prohibit final_session_id and daily-plan finalization.
Current writing_drafts.session_id and writing_generation_batches.session_id are NOT NULL foreign
keys into daily_sessions. content_candidates and writing_generation_items also assume daily-session
candidates. Therefore the independent conversation cannot produce correctly attributed durable
drafts through the current schema. Creating a fake daily record or finalizing V2 would be incorrect.

Conversation-to-draft generation is visibly disabled. This is NOT a finished Brain Dump-to-Short-Posts
workflow or writing-quality acceptance. The current adapter works only for records already in the
application database; it cannot expose founder records held only in a separate worktree/database.

### Proposed contract to approve before crossing the boundary

- Generalize the POSTS-owned draft/batch source to a tagged union: one real daily_session OR
  one real conversation, never both/neither. Preserve existing IDs, text bytes, revisions, timestamps,
  candidate modes/rationale, duplication lineage, triggers and accepted URLs.
- For the conversation branch: nullable legacy session_id; conversation_id foreign key; immutable
  source snapshot containing each selected user turn's ID, sequence, timestamp, input method,
  exact quote, offsets (Unicode code points) and text hash. No surrogate daily session.
- Preserve the existing generation endpoint for daily sources. Add the conversation source variant:
  {type: "brain_dump_conversation", conversation_id, authorization_revision,
   selections: [{turn_id, start, end, expected_text_sha256}]}.
  Server resolves all text from its own database and rejects assistant/BUILD/foreign messages.
- The request separately identifies any approved preference revision and selected sample approvals.
  Its idempotency digest binds source snapshot, content-authorization revision, style inputs and
  guidance. External transmission needs a fresh explicit consent to exactly that visible payload.
  Never add remembered context or unselected conversation turns automatically.
- Recheck consent/source/preference revisions immediately before transmission and before output
  commit. Revocation/stale results produce no drafts, while any paid attempt remains honestly billed.
  Persist immutable generation provider/model/usage evidence; never infer mode from parent sessions.
- Generalize candidate/item relationships for conversation drafts rather than inventing a daily
  content_candidate. Keep all accepted outputs atomic. Existing editor/export/history must resolve
  both source types, including duplicated drafts, without relying on a daily session ID.
- Migration tests must start from the accepted schema-9 records, with BUILD checkpoints and
  consent revisions populated; verify exact old values, all foreign keys/triggers, new source
  attribution, revision conflicts, duplicate/restart/export, revocation during provider delay and
  retry idempotency. Keep schema version 9; use a POSTS-local feature migration marker.
- Affected files: src/posts.py, src/writing_generation.py, src/db.py, src/server.py,
  src/writing_conversations.py, src/static/posts.js, src/static/short-posts.js,
  src/static/conversation-posts.js, src/static/app.js and their targeted tests.
  No shared Brain Dump tables need changing; the necessary change is POSTS' daily-only storage contract.

### Native Brain Dump V2 handoff contract (other worktree, not edited)

When its code is deliberately integrated into the same application/database, add one link beside
Save and leave in src/static/brain-dump.js:
  #posts/brain-dump/<encodeURIComponent(conversation.id)>
Pass only the existing conversation ID. Do not pass transcript text in the URL, finalize, copy
records, imply permission, generate automatically or change the native #brain-dump/<id> route.
The POSTS adapter then resolves that same saved ID from the unified database. The original native
screen remains responsible for continuing the conversation. No cross-chat message or other-worktree
edit was performed.

## Focused evidence and preview

- Nine new Python source/consent/style/storage/HTTP contracts passed via
  python -B tools/rehearsal_tests.py test_writing_conversations.
- Three directly affected legacy generator tests passed: selected-source/context boundaries,
  exact provider payload, and edit/duplicate/export/restart lineage.
- Seven new JavaScript tests passed: escaped native UI, separate permission, explicit style opt-in,
  delayed failure/edit preservation, reset, actual source router, delayed-route exclusion and
  pending navigation protection (some combined in one case).
- Six affected workspace tests and only the four existing actual-router delayed duplicate
  navigation/failure regressions passed. Full accepted suites were not repeated.
- Browser: selected synthetic saved source initially hid user text; explicit content permission
  exposed three exact user messages (excluding assistant); reviewed synthetic style saved and
  reopened after refresh and a same-database process restart.
- Product preview: http://127.0.0.1:52267/#posts
  Launcher: python -B tools/preview_writing_conversations.py --session 4431b02e615448a4a0621c1ce8ce77e3 --port 52267
  Fixture identity is explicitly synthetic. No founder database/history copied, no AI-generated posts
  fabricated. External providers/network, startup/project-open/connected ingestion and generation
  mutations are disabled. The preview retains its marked disposable database.
- Existing mock preview on port 64779 and the earlier preparation harness on port 62686 are not
  replaced or reset.

## Completion order remains explicit

Next bounded implementation: approve and implement the shared conversation draft-source contract;
connect temporary/approved style inputs, then run the separately consented real-AI Short Posts gate.
After that: Long Post source-supported topic choices -> selected substantial draft; then Newsletter
three-day cycle AND at least three distinct eligible authorized Brain Dumps -> three topics -> one
selected substantive issue. Neither format is removed or completed by this adapter.

Final checks: original ten-draft database retained its entire logical SHA-256; protected writing-store,
provider, daily-processing and both old launcher files retained their SHA-256 values. The new preview's
same-database restart preserved file identity and all four original messages, permission and reviewed
preference records exactly. Browser reset/revocation then deliberately cleared only synthetic style/
writing permissions; all four messages remain. Founder preview is returned to #posts with no content
permission or reusable style pre-granted. Final assets/APIs returned HTTP 200; syntax/whitespace checks
passed. Screenshot: posts-conversation-native-oct22.jpg in this chat's visualization directory.
