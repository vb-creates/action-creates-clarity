# Native Brain Dump V2 → POSTS handoff: precise activation boundary

> Historical boundary resolved by the approved October 27 storage activation and handoff. See [activation report](acc-posts-handoff-activation.md). Real AI calls remain disabled.

October 27, 2026. Status: BLOCKED for the complete four-owner product flow. This was a focused source/contract inspection, not an implementation pass or founder acceptance. No application code, database, receipt, permission, provider setting or running process was changed.

Worktree: C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0.
Branch: codex/acc-posts-phase4b-integration.
Roadmap: [ACC Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6), with the founder's latest source-handoff task governing scope. No Notion completion state was changed.

## Reusable implementation already present

- Native V2 retains original conversation/message IDs, order, timestamps, exact user words and append-only corrections. Its existing conversation screen links into Your Writing Voice only where same-owner writing storage exists.
- ConversationWritingSources provides a database-local saved-conversation catalog, independent revisioned POSTS permission, current-user-message hashes, revocation and opt-in editable/resettable preferences.
- writing_native.resolve/prepare resolve only selected user-message IDs/spans/hashes, preserve Unicode offsets and source provenance, derive guidance from those words and apply only permitted opted-in preferences.
- NativeGeneration and the existing writing-generation service already implement mock-capable 3–5 Short Posts, request/context fencing and retry idempotency, with existing durable native drafts and the shared editor/history/duplicate/save/reopen/export facade. This does not mean real AI writing quality is accepted.
- These mechanisms can be reused. No replacement source form, synthetic daily session, conversation copy or separate UI is needed.

## Confirmed storage and access boundary

The active approved manifest/receipt metadata and four metadata-only GET /api/capabilities requests agree:

| Owner | Approved write scopes | Current writing capability |
| --- | --- | --- |
| history | None | Read-only history; no POSTS storage |
| native-early | native_write, writing_write | Same-owner conversation-writing storage present |
| native-later | native_write only | No POSTS storage or writing permission |
| founder-writing | writing_write | Existing legacy drafts/history only |

The blocked persistent source is:
C:\Users\Vaibhav\Documents\ACC-Private\stores\native-later\acc.sqlite3

Its verified schema lacks the ten existing POSTS contract tables:
- writing_drafts
- writing_generation_batches
- writing_generation_items
- posts_conversation_authorizations
- posts_voice_preferences
- posts_storage_features
- conversation_writing_batches
- conversation_writing_drafts
- conversation_writing_items
- conversation_writing_selections

This table inventory comes from the already verified handoff schema evidence; the running host confirms writing_workspace=unavailable, native_same_store_writing=false and writing_write=false. No live SQL or protected conversation content was read for this assessment. Its native records cannot be handed to another owner's draft tables without changing ownership/provenance/FK design, and that workaround is not proposed.

## Remaining in-product gaps

1. The native screen's current link navigates to the source page; it is not an exact-word selection/consent handoff.
2. ConversationWritingSources.get hides the writing-source words until permission is granted. The required workflow must instead let the person review actual user words in the native source context before granting POSTS-use consent. Any changed source must be re-reviewed; existing hash/revision fences remain.
3. The guarded owner host allows permission/preferences/local preparation but deliberately rejects POST /api/writing-generation. Existing service tests therefore do not establish a complete flow through this host. Code must connect the existing service under current permissions, with mocked transport only in automated fixtures and honest disabled-provider behavior in normal offline use.
4. native-later cannot participate at all until its missing storage and writing scope are separately approved.

The presence of a full writing workspace capability for native-early is not a claim that all four owners already support this full flow. Paid providers remain disabled; the Brain Dump conversation allowance does not authorize POSTS generation.

## Why work stopped here

The founder explicitly required stopping at a missing database contract or permission. Installing these tables would be a migration, and adding writing_write to native-later would activate a currently unapproved scope. Neither was authorized by this task. No application feature was changed while discovering this boundary; only this report was added. No unrelated tests or already accepted founder checks were repeated.

Automated evidence in this task: four successful owner-scoped capability metadata requests, checked against the reviewed owner receipts and verified schema inventory. Full-flow mocked verification was NOT claimed; it follows the compatible contract activation/code completion.

## One smallest compatible next task requiring approval

Approve a backup-protected, POSTS-only storage activation for native-later, using the already implemented ten-table contract and the same writing_write permission already used by native-early:

1. Verify a fresh consistent private backup and the existing source identity/integrity/FKs/consent/revision metadata. Preserve the three other owners and every original/evaluation database.
2. Validate the exact existing POSTS-only CREATE statements/triggers/indexes and feature marker on controlled local fixtures; install only that additive contract transactionally after approval. Keep global schema version 9 and native conversation/message records unchanged. Do not install reading, Long Post or Newsletter storage.
3. Default all new content permissions to denied and reusable preferences to disabled. Storage activation grants no per-conversation POSTS permission and no external transmission permission.
4. Issue narrowly updated access receipts with writing_write added only to native-later, retaining all roles and identities. Keep history strictly read-only; no BUILD scope changes, owner merge or cross-database conversation copies. Any required host restart must use the guarded pathway and revalidated code pins; no AI policy is armed.
5. Resume the already requested source-review/consent UI and existing-service route wiring, then run only the full handoff's mocked owner/withdrawal/source-change/guidance/draft persistence regressions. Do not require another founder browser exercise.

This is the single next storage-parity task. It unblocks completion using the existing implementation rather than rebuilding POSTS. No live AI calls, credential access, ingestion, schema installation, scope activation, host restart, commit, merge, deployment or paused-worktree modification occurred in this task.

