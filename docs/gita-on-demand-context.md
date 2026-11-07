# Gita and integrated Codex context — October 30, 2026

October 31 update: the subscription reply has completed successfully. The first
real context import is now prepared and validated in RAM, with source text kept
privately and no production history activation yet. See
[First usable context import](memory-first-use-2026-10-31.md) for the exact remaining
database/scope/restart approval. The source limitations below remain relevant.

Source code is implemented; this history feature and the subscription runtime
have not been activated. Do not infer delivery from synthetic tests or a queued
refresh. The October 29 reviewed-contribution bridge is a separate, historical
activation; its expired grants are not silently extended here.

## Authorized source boundary

The founder approved ongoing, revocable use of Gita conversation text, including
automatic selection without approving individual excerpts. The source project is
`g-p-6a7be1ef8f388191a52ef9382cdd8b8a` (`gita`). Attachments, unrelated projects,
credentials, raw journals and historical BUILD content are excluded. The new
history policy supports `expires_at: null` for this standing permission; this
does not renew any old connector or inference allowance.

The separate Codex source is project `b66ac642-e2d7-48df-b1f5-e36add6f9bd1`,
bound to the absolute integrated worktree
`C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0`.
The old `acc-posts-v1` conversation is historical evidence, never current worktree
observation. Conversation statements, assistant implementation reports, reviewed
decisions and independently observed Git metadata retain distinct provenance.
No new Git capture is part of this feature.

## Implemented behavior

- `src/project_history.py`: strict source policies, append-only packet import,
  idempotency, retained edits, source revocation, keyword retrieval and coverage.
  Its four tables, one index and six append-only triggers belong in the existing
  selected native owner DB. Global schema version remains 9. The explicit
  installer is never invoked during startup or page opening.
- `src/project_history_evidence.py`: automatic bounded excerpts in the existing
  typed TODAY envelope. Original message identity, role, hash, excerpt offsets,
  available source dates and capture time remain separate. Unknown dates stay
  unknown. Changed or revoked evidence invalidates prepared requests; saved user
  words survive and a new response attempt can prepare fresh context.
- `tools/project_history_bridge.py`: bounded stdio publisher under existing
  receipt/storage guards. It receives source packets; it cannot fetch native
  ChatGPT history, approve decisions or invoke providers.
- `tools/acc_context_hook.py`: supported local Codex `UserPromptSubmit` and `Stop`
  event input only. It publishes new prompts/final replies from the exact worktree
  without reading `transcript_path`. Optional prompt context uses dated cached
  Gita excerpts. No continuation, provider call, journal fallback or idle timer.
- Existing guarded launcher, owner routes, native request tickets and browser
  disclosure carry these sources. `project_history_write` is a new explicit
  native-only receipt scope. Other workstream permissions remain unchanged.

ACC opening/conversation activity coalesces a local refresh request. It does not
perform source collection, contact Codex, start a model or make cached evidence
fresh. A real source publisher must fulfill the request. No automation or
scheduled polling was created. Codex hooks require explicit client review/trust
and effective delivery verification; writing the hook code is not installation.

## What was actually established about Gita

The recent-chat catalog exposed eight chats. The Gita project UI exposed twelve
identified chats. Supported history-tool reads reached all twelve, returning 108
messages in bounded views; two reached the 20,000-character limit. These bodies
were not imported into ACC or written into repository files.

An end cursor from this tool does not establish full original history: some
returned views begin after their chat creation date. `coverage_complete` and
`upstream_full_history_verified` therefore remain false. Separate fields describe
coverage of the returned window; they must never be presented as complete Gita
history. Deleted chats, archives not listed, attachments and alternate branches
were not attested.

The Gita project menu and settings were inspected read-only on October 30. No
project-only export control was visible. An accidentally changed sidebar pin was
reversed. No project settings were saved. No supported project-history API or
ordinary Gita message webhook was established. Subscription sign-in does not
grant conversation/memory access. Account export availability and its schema have
not been verified, and no full-export importer is implemented.

Consequently the Gita source producer remains incomplete. Supported native-tool
publication can supply partial context deliberately; the standalone ACC process
cannot invoke this desktop session's tools. Browser DOM capture would be a
separate, brittle adapter requiring installation/access review, not a verified
official full-history feed. Do not introduce polling or hidden endpoints to hide
this limitation.

## Minimal activation sequence and remaining conditions

Use the subscription path described in `chatgpt-subscription-connection.md`; no
API key or API fallback is permitted. The founder must verify account-side paid
extra usage/credit overflow is off. Bind the actual account/workspace, reviewed
model, applicable quota bucket and executable/config hashes in a new versioned
policy. These values must be derived, not guessed from old receipts. The proposed
subscription attempt allowance and expiry need concrete founder review before
installation; source access and inference permission are different permissions.

Prepare one combined activation: exact current service/manifest/receipt/backup
preflight; preserve all existing owners, rows, permissions and prior receipts;
explicitly add only the history contract to `native-later`; create new matching
receipt copies and manifest; bind the Gita and Codex policies to that manifest;
install/review the local project hook without overwriting existing client
configuration; then perform one approved guarded restart and read-only delivery
checks. No test AI message is sent by the agent. No unrelated source activation,
Git capture, journal discovery, Notion access or LEARN/POSTS provider change is
included. An expired bridge grant requires its own exact replacement approval.

For the first genuine conversation, full Gita backfill is not a prerequisite:
clearly labelled available excerpts can help while ACC saves new conversations
itself. However, do not claim that ACC automatically receives future ordinary
Gita messages, that all ACC words are automatically published back into Codex,
or that complete shared history is operational. Those producer paths still need
supported source access and delivery verification.

## Verification

Previously completed focused checks: 17 history Python tests and 13 affected
browser tests passed. Three new receipt-bound integration tests now pass in
`tests/test_project_history_integration.py`, covering actual owner HTTP routes,
guarded stdio reopening and launcher wiring without startup collection/migration.
All use synthetic stores and mocked providers. No production DB, receipt,
permission, service or account setting was changed for these tests.

Official references:

- https://learn.chatgpt.com/docs/hooks — supported local events, trust and cloud
  orchestration limitations.
- https://learn.chatgpt.com/docs/sign-in-with-chatgpt — shared plan usage,
  account-side limits/credit controls and no conversation-history grant.
- https://developers.openai.com/plugins/build/extensions — documented extension
  surfaces; no whole-project transcript subscription was established.
