# Gita / Codex → reviewed ACC business context

October 29, 2026. Code implemented in the existing integrated worktree. **Not activated.**

## Intended daily experience

Brain Dump → clarity → BUILD stays intact. Today also links to **Where we are**
when an explicit project bridge is installed. Gita and Codex can read the narrowly
reviewed business context and submit decisions, stage assessments, tasks, facts or
progress for the founder to accept, edit, reject or withdraw. Accepting a task
never starts a Codex turn or authorizes execution. Progress and business facts
remain reports, even after review. No personal discovery, old belief or original
Brain Dump is overwritten.

The supported project catalog exposed one ChatGPT project named `gita`:
`g-p-6a7be1ef8f388191a52ef9382cdd8b8a`. The integrated local project is
`b66ac642-e2d7-48df-b1f5-e36add6f9bd1`, at
`C:/Users/Vaibhav/.codex/worktrees/posts-phase4b-rehearsal/action-creates-clarity-v0`.
This discovery read project metadata only. No Gita chats/files, Codex journals or
private records were read. These IDs identify the proposed connections; no grant
or client configuration was installed from the catalog result.

## Implemented path

1. `tools/project_context_mcp.py` is a standard-library, newline-delimited JSON-RPC
   MCP server over **stdio**. It requires an exact four-owner manifest approval,
   an exact project-bridge policy approval, and one explicit source ID. It opens
   only the selected native owner through the existing receipt-bound database
   adapter. No initializer, recovery or schema install occurs. Existing guards
   disable providers, credential loading, journal ingestion and external sockets.
2. `acc_read_business_context` returns only the configured project's bounded,
   accepted contribution records. Raw conversations, BUILD transcripts, memory,
   POSTS drafts and LEARN activity bodies are excluded. Edited-away original
   wording and unreviewed titles remain in the founder view, not shared context.
   Source kind, project identity and authorization revision must still match.
3. `acc_propose_business_update` inserts an immutable source-bound proposal. The
   source/project/revision come from approved launch configuration, not tool
   arguments. Original text, dates, nullable thread/turn/item locators and a
   server-computed submission digest are retained. Reusing the same proposal ID
   and exact packet is idempotent; changed content/source authority conflicts.
   Grant checks before and after insert roll back a revoked write.
4. The selected native owner's ordinary, same-origin ACC review route records
   append-only reviews with exact source digests and optimistic revisions.
   Connectors have no accept/review/run tool. The review controller preserves
   unsaved and late wording, blocks owner switching/pending navigation, warns on
   refresh and never automatically retries a mutation.
5. `ProjectBusinessEvidence` wraps the existing optional `project_evidence`
   interface. It can combine reviewed contributions with a matching typed
   `TodayContextSelection`, including approved dated documents. The original
   frozen-document adapter remains usable without a bridge. An incompatible
   combination fails rather than silently replacing sources.
6. The existing unchecked source choice selects one immutable envelope for the
   pending user message. TODAY's exact serialized request, request hash, separate
   transmission consent and response diagnostics are reused. New accepted
   decisions, changed reviews, source expiry/revocation and changed base evidence
   invalidate a prepared request. Frozen preview recovery reads no business
   source bodies and never recaptures/resends after restart.

The typed envelope separates `founder_confirmed_decisions`, `reviewed_next_actions`,
`connector_reported_progress`, dated `reported_implementation`, observed Git state
and explicit unknowns. Only founder-reviewed wording is selected. A source grant
or proposal acceptance does not constitute independent outcome verification.

## Storage and permission boundary

The feature uses the existing selected owner database. It adds exactly:

- `project_context_features` (feature version 1).
- `project_contributions` (immutable submitted records).
- `project_contribution_reviews` (append-only founder review events).

`project_contributions.install_schema()` is an explicit schema-v9 savepoint
installer for synthetic fixtures or a separately approved additive migration.
No ordinary startup, guarded launcher, MCP call or HTTP route invokes it.
The global SQLite version remains 9. The runtime needs the separately granted
`project_context_write` scope; its SQL authorizer permits only contribution/review
inserts and denies feature changes, deletes, DDL and cross-domain writes. No
genuine schema, permissions, backup or receipt was changed for development.
The existing receipt code-hash map also pins `tools/project_context_mcp.py`;
an altered standalone entrypoint cannot reuse a matching owner receipt.

Normal startup does not attach a bridge. Guarded startup accepts only paired
`--project-bridge-policy` / `--approve-project-bridge-policy` arguments. Without
them, MCP is not running and business routes remain denied. Adding a bridge
requires the exact native owner and installed contract; there is no owner fallback.
Saved reviews remain readable/reviewable after connector permission expiry.

## Exact policy contract for later approval

The JSON object has exactly `version`, `owner`, `manifest_sha256`, `project_owner`,
`project_id`, `expires_at`, `sources`, and `max_context_records`.

Proposed owner is `native-later`, project owner `history`, logical project
`c3be0a7e-e345-474e-8142-b49c8dbd5882`. This is a reference, not permission to query
history's database. Manifest digest, expiry and per-source revisions must be
freshly and explicitly approved; old Git/TODAY one-shot approvals do not authorize
this new write contract.

Each of at most two sources has exactly:

```
id: gita or codex (a configured identity, not an incoming claim)
kind: chatgpt_project or codex_project
project_id: the exact approved source project ID
authorization_revision: an explicit positive revision
scopes: read_reviewed_context and/or submit_proposals
```

`max_context_records` is 1–6; four is the proposed initial bound. TODAY still
enforces its existing 20-record/12,000-byte envelope and full-request ceiling.
Oversized selections fail with the user message retained; they are not silently
truncated. The view shows up to 50 recent proposals, with an omission count.
Original report dates are distinct from receipt/review/capture dates.

The configured project ID binds a connector to an authorized ACC destination.
**It does not cryptographically attest the originating ChatGPT project or Codex
thread.** Supplied source locators are declared evidence; absent IDs remain null.
The protocol does not independently fetch or verify those chats. Historical
`acc-posts-v1` material is not imported or promoted to current integrated progress.

## Connecting the clients later

Codex can use the stdio MCP command directly after separately approved client
configuration. Gita can use the same private stdio server through a separately
approved Secure MCP Tunnel associated with the founder's ChatGPT workspace and
Platform organization. Official tunnel documentation supports stdio targets:
https://developers.openai.com/api/docs/guides/secure-mcp-tunnels

The tunnel supplies private transport/access control; setup requires its own
account permissions and runtime credential. No tunnel, plugin, external account,
API key or OAuth setting was configured here. Do not expose this stdio service as
an unauthenticated public HTTP endpoint. Use each configured connection from the
intended Gita/Codex work; the transport itself does not prove project membership.

Example command shape (placeholders are deliberately not installable):

```
python -B <integrated-worktree>/tools/project_context_mcp.py
  --manifest <approved-owner-manifest.json>
  --approve-manifest <exact-manifest-digest>
  --bridge-policy <approved-project-bridge-policy.json>
  --approve-bridge-policy <exact-policy-digest>
  --source gita
```

Use a separately bound `--source codex` connection for Codex. Both use the same
review ledger; no second business database or context system is created. Source
policy content and expiry are checked per operation. Changed/missing/expired
policy stops access; a new revision/digest requires explicit approval. Existing
saved records/reviews are retained. Provider allowance revocation and connector
revocation are independent controls.

## Verification and remaining live boundary

Changed files in this implementation:

- Proposal/review and connector code: `src/project_contributions.py`,
  `src/project_bridge.py`, `src/project_business_evidence.py`,
  `tools/project_context_mcp.py`.
- Existing request, owner and launcher integration: `src/today_project_context.py`,
  `src/today_context.py`, `src/native_ai.py`, `src/owner_database.py`,
  `src/storage_owners.py`, `src/owner_routes.py`, `src/private_storage.py`,
  `src/server.py`, `tools/private_acc.py`, `tools/serve_shared_writing.py`.
- Browser review/disclosure/navigation: `src/static/project-context.js`,
  `src/static/native-brain-dump.js`, `src/static/app.js`,
  `src/static/storage-owners.js`.
- Synthetic regressions: `tests/test_project_bridge.py`,
  `tests/test_project_bridge_integration.py`, `tests/test_project_context.js`.
- This document. Earlier approved implementation-report documents were not edited.

54 distinct focused Python regressions passed: 29 new bridge/integration tests
and 25 directly affected existing envelope, TODAY, owner-isolation, shared-asset
and native-context checks. 28 JavaScript checks passed: eight new review tests,
nine owner-selection tests, nine TODAY context/preview checks and two native router
checks. Sixteen changed Python files passed AST parsing, and four changed browser
scripts passed Node syntax checks. Provider responses were mocked; none of these
results establishes live GPT quality, connector availability or business outcomes.

Development checks use synthetic databases, receipts, source policies, transports
and stdio streams only. They exercise actual owner HTTP routes,
receipt-bound stdio startup and the guarded launcher, owner isolation, exact words,
idempotency, append-only review, stale revisions, source changes, SQL restrictions,
rollback, existing native words, typed evidence composition and request provenance.
Actual controller checks cover escaped content, source choice, late input,
navigation/owner changes and no automatic provider request.

No genuine app was restarted or private data read. No provider call, Git capture,
process identity probe, journal discovery, branch/merge/deployment operation or
production configuration change was performed. The existing first GPT response
and all connector/tunnel activations remain unperformed.

One later activation package should cover verified backup/preservation evidence,
the exact three-table addition and target-owner scope, versioned matching receipts,
the bridge policy, the chosen typed TODAY evidence and a valid native AI allowance,
one guarded ACC restart, and explicitly approved client/tunnel setup. Keep other
owners/workstreams and LEARN/POSTS provider gates unchanged. The founder then opens
Today, reviews initial proposals, selects business context and approves the exact
GPT request in-app. No test conversation or paid send should be submitted on the
founder's behalf. Existing expired allowances must be replaced explicitly, not reset
or silently extended.
