# TODAY → Codex → TODAY development handoff — 1 November 2026

Status: implemented and synthetically verified in the existing integrated worktree;
**not activated on genuine storage**. The founder authorized code and offline tests
after the read-only assessment. No production migration, permission change, control
file update, restart, model call, commit, merge, deployment or other-worktree edit
was performed. No private journals, credentials or genuine databases were opened.

The founder reported one genuine source-aware TODAY conversation before this work.
That proves that supplied context reached that conversation. This implementation
does not turn it into evidence of task execution or whole-product completion.

## Implemented behavior

The existing native conversation has a capability-gated **Prepare a Codex task**
entry. Without an explicitly supplied handoff service the entry is absent and
the new owner routes reject requests. The current running Python service was not
restarted; refreshed static files cannot activate the feature by themselves.

The founder selects saved user words and reviews an objective, intended business
or user benefit, exact permitted code/test scope and acceptance test. Existing
source-message resolution, owner isolation, digests and optimistic review checks
are reused. Source references retain original IDs, sequence, dates and hashes;
the handoff does not copy Brain Dump bodies into another store. Native conversations
remain independent and are never finalized or converted into BUILD projects.

Preview creation and approval do not execute work or call a model. Approval is
append-only, unchecked in the interface, and bound to exact wording/source hashes.
The founder must separately copy and submit the complete packet to the existing
Codex chat in the named worktree. Existing reviewed business tasks still have
execution_authorized=false; their meaning and review records were not changed.

The copied packet starts with ACC-DEV-HANDOFF/1 and carries the task ID, exact
payload digest, approval revision, originating owner/conversation and source
references. It includes fixed restrictions excluding private data/journals,
permissions, restarts, paid calls, other worktrees, commits, merges and publication.
The task must fit those restrictions. Broader work needs a later reviewed contract.

The existing authorized Codex event endpoint remains the sole result path. The
existing publisher's prompt/final-reply whitelist and journal exclusion are unchanged.
Only an already-saved captured prompt matching the exact approved packet can be
linked. A final report needs the same actual Codex thread/turn and this first line:

```text
ACC-DEV-RESULT <task-id> <payload-sha256> <approval-revision>
```

Actual captured item/page/message hashes and receipt dates are retained. Event
membership remains worktree-publisher-reported. Delivery time is not an invented
execution timestamp. No intermediate command transcript or independent verification
is claimed. Duplicate delivery preserves the original link; different turns,
changed packets, missing markers, revocation and source-policy mismatch cannot
replace it. Ordinary history is retained when task linkage is refused.

TODAY prioritizes the originating conversation's linked report independently of
unrelated latest-report ranking, using its existing bounded Codex envelope and
saved-response diagnostics. Task ID/revision/digest and source locators accompany
the excerpt, along with at most 300 characters per approved task field and explicit
truncation notices. Handoff consent covers this task-summary/report use in TODAY
on the founder's Send; partial task text never conveys broader execution scope.
The new source check is revalidated before transmission and saving;
an additional validation inside the native reply's SQLite writer transaction
prevents a review/revocation between the outer check and reply insertion.
An edited source report loses the old task link. A revoked/expired handoff does
not prevent a fresh ordinary TODAY question from using other authorized history.

Exact saved source hashes fence a handoff. Appending ordinary conversation messages
does not rewrite or revoke its task. To change a task, withdraw its approval and
create a new exact preview; do not infer approval changes from arbitrary prose.
The copied packet cannot be recalled from outside ACC. Withdrawal blocks subsequent
ACC linkage and stale prepared TODAY use; it cannot stop a separately running Codex
task. No automated cancellation or execution control is claimed.

Task-form drafts and ambiguous-preview request identities are namespaced by owner
and conversation in this open page. Pending operations block navigation/workspace
switches. Unsaved wording prompts before leaving/refreshing; confirmed refresh or
closing can discard unpersisted form wording. Saved previews/reviews survive reload.
Copy rechecks approval and provides an exact-text fallback if the clipboard fails.

## Future activation contract — not issued or applied

Reuse the existing native-later database. No replacement database, consolidation,
BUILD write grant or development executor is needed. The three additive tables are:

- development_handoffs: immutable task wording and source-reference payloads.
- development_handoff_reviews: append-only approval/withdrawal revisions.
- development_handoff_events: append-only captured submission/result locators.

The explicit installer is src/development_handoffs.py:install_schema. Its SCHEMA
contains nine statements: three tables and six append-only triggers. The global
schema remains version 9. No startup or request invokes the installer. Existing
table definitions and prior records are not changed. Incomplete/different contracts
are rejected rather than repaired.

Frozen schema hash, SHA-256 of compact UTF-8 JSON for SCHEMA:
`a6197ab13e07bfbf76c6a5c3123849963f9b9f33fda6ed49b6aa828f73d05002`.

Only the selected native owner would gain development_handoff_write; the SQL
authorizer confines it to these three tables. Native/history/writing/reading and
project-context permissions remain separate. The new policy has exactly:

```text
version: 1
owner: native-later
manifest_sha256: exact new reviewed four-owner manifest digest
worktree: exact existing integrated worktree path
expires_at: explicit future aware timestamp, separately approved
codex_source_sha256: exact retained/rebound Codex event-source policy digest
```

The guarded launcher accepts the paired --development-handoff-policy and
--approve-development-handoff arguments. Both default to absent. It validates
the policy, owner, manifest, worktree, expiry and exact existing return-source
binding, then constructs the service without DDL. A separate native handoff grant
never enables tools in TODAY's restricted inference runtime.

Before live use, the founder must approve a concrete activation bundle covering:

1. A fresh bounded service/source/schema/receipt/backup and no-active-work preflight,
   plus a verified native-later backup. Do not assume historical PIDs or hashes.
2. Exactly the additive SQL above and native-later-only new write scope, under a
   preservation transaction. Other owners retain their schemas and permissions.
3. Versioned receipts/code pins and the exact new policy/manifest bindings. Preserve
   old receipts, backups and the full existing allowance ledger, including every
   spent/prepared/revoked ticket; do not initialize or reset an allowance.
4. Retain existing source scopes/expiries. If the new manifest requires rebinding
   the existing versioned Codex publisher commands, review/trust only those exact
   bindings through supported controls. Do not inspect private settings/journals or
   renew access silently. New source files are not implicitly added to TODAY's
   existing exact-file grant.
5. One separately approved guarded restart and metadata/asset/preservation checks,
   without automatically creating or submitting a founder task or model request.

No genuine activation bundle or current policy digest was manufactured here:
the required private metadata was deliberately not read. Preparing that bundle is
the next authorization boundary. It must stop on drift, pending activity or scope
mismatch. There is no automatic rollback by restoring/resetting user databases.

## Verification

158 affected Python checks passed, including 13 new handoff checks:

```text
python -B tools/rehearsal_tests.py test_development_handoffs test_owner_routing test_native_ai test_project_history test_project_bridge test_project_bridge_integration test_daily_shared_context test_daily_context_reliability test_workspace_context
```

These use the offline rehearsal guard, synthetic temporary databases and fake
inference only. Checks cover the actual guarded HTTP routes, default denial,
exact owner/manifest/Origin/source binding, immutable words, schema rollback,
revocation at send/save, duplicate events, changed reports and other-owner
preservation. Actual native ticket/save/reopen tests retain report provenance.

66 focused JavaScript checks passed:

```text
node --test tests/test_development_handoffs.js tests/test_native_runtime.js tests/test_storage_owners.js tests/test_project_context.js tests/test_project_history_ui.js tests/test_today_exact_request.js
```

They include seven new UI/router/capability checks. No real browser visual or
genuine end-to-end execution acceptance is claimed. Changed Python syntax passed;
the frontend suite parses/executes the modified controllers and actual app router.

Broader frontend probing found three existing assertions failing in
test_subscription_ui.js and test_today_context.js: old Connections and context
markup, prepared-request copy, and the phrase "not live activity". All three
reproduced with the handoff additions removed from native-brain-dump.js in memory.
No Git baseline was read. Those unrelated tests/product labels were not rewritten;
do not describe the entire frontend suite as passing.

Acceptance for the first future founder task: approve/copy one bounded task,
submit it yourself in the existing worktree's Codex chat, receive one exact marked
final report through the existing hook, and ask TODAY in the originating saved
conversation what happened. Inspect task/revision/thread/turn/hash diagnostics.
Distinguish Codex-reported checks, production activation, founder use and business
results. A convincing answer alone does not establish the round trip.
