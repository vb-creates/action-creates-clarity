# ACC daily shared context — 31 October 2026

Status: **activated with founder approval on 31 October 2026**. Exactly one
guarded ACC restart was used. Native memory is enabled, ACC's separate Notion
OAuth connection was verified, and both Codex update hooks are now officially
trusted and enabled. A genuine live Codex callback and the founder's first GPT
reply using all new context remain unverified; no model test was submitted.

## Activation and preservation record

The approved plan below was installed in the versioned `daily-context-20261031-r1`
control directory. All 56 original native-later tables and their rows were
preserved; the other three database files remained byte-for-byte unchanged.
Prior receipts, backups, permissions, ACLs and spent allowance state were
preserved. One previously spent attempt remains spent, with 9,999 remaining
at activation. A transient SQLite journal stopped the initial final comparison;
the subsequent read-only comparison passed without another restart, recovery
operation or checkpoint. Its record is `post-start-preservation-result.json`
in the ignored activation workspace.

The founder completed Notion's one-time sign-in. ACC verified the expected
workspace and read/search availability. The existing subscription account was
refreshed through supported metadata controls, without inference.

Two separately approved loading corrections were necessary: project-local hook
registration was not discovered by this installed Codex client. The original
project config was restored exactly, and the two hooks were registered in the
user config behind an exact-worktree gate, preserving all existing settings
and a verified backup. Outside this integrated worktree the gate exits before
reading input or starting the publisher. Official `/hooks` review trusted both
definitions; supported `hooks/list` confirms both enabled, trusted, matching the
approved command, with no errors or warnings. No private trust store was edited.

The trusted hook hashes are
`55414433e84a18eb7a431ff9c235ec15ef16ee90b020ce71d7f2b15b2b39845b`
(prompt) and
`881eb51f0fd30b2ccd93301a10501ff5da98abb97aa20424dff5d858632fb2be`
(final reply). This verifies registration and trust, not delivery of an actual
event from an already-running Codex chat. The original project-local hook plan
below is historical and superseded by these approved loading corrections.

The intended experience is: open My ACC, speak or type, and Send. ACC uses its
existing ChatGPT-subscription backend, relevant saved ACC conversations,
delivered Codex context, and current relevant Notion page text. Exact input and
source details remain available under Connections and context. Normal Send
does not add a per-message consent checkbox or storage-owner selection.

## What changed

- `src/subscription_ai.py`: explicitly reviewed policy version 3 enables
  same-owner native memory. Versions 1 and 2 keep their existing boundaries.
- `src/native_ai.py`: request assembly includes native recall and optional
  `authorized_notion_context` alongside `authorized_codex_history`; all use the
  existing ticket, request hash, response-attempt, revocation and saved-response
  provenance flow. One byte budget retains the latest words and source hashes,
  trimming optional native history with omission counts if needed.
- `src/native_brain_dump.py` / `src/brain_dump_memory.py`: same-owner V2 recall
  includes relevant earlier discussions and bounded recent context for broad
  questions such as “Where were we?” Historical assistant text remains advice
  or a report, never a confirmed user decision. Retry recall is bounded to the
  current saved attempt time rather than the original question date.
- `tools/acc_context_hook.py`: supported local Codex prompt/final-reply events
  populate the existing project-history tables. On a Codex prompt, the hook also
  supplies bounded same-owner ACC statements and attributed adjacent replies,
  reserving a place for the latest saved statement. No transcript_path, journal,
  Git metadata, hidden history endpoint or environment inspection is used.
- `tools/acc_live_context_hook.py`: a self-hash-checked, versioned, standard-library
  publisher posts only whitelisted event fields to the already-running approved
  ACC service. It never opens databases or imports changing worktree modules.
  The service binds its ingestion functions at startup and reuses its already
  opened owner. Development edits therefore do not reopen receipts against
  changing code on every event. Normal guarded startup still verifies code pins;
  this does not authorize running changed production code after a restart.
- `src/notion_context.py`: official Notion MCP OAuth/PKCE, single-use state,
  token refresh and current-user Windows DPAPI credential storage. ACC itself
  can call only get-self, tool-access, search and fetch. Each Send verifies the
  expected workspace and existing-plan access before retrieving up to three
  pages. Attachments are not downloaded. Source text, returned-text hashes,
  excerpt offsets, page IDs/URLs and supplied edit dates remain attributable.
- `tools/private_acc.py`, `tools/private_owners_runtime.py`, `src/owner_routes.py`:
  digest-bound source startup, Notion-only TLS scope, one-time sign-in callback
  and revocation. Startup and GET/page opening perform no source collection,
  OAuth token reads, model calls or migrations.
- `src/today_project_context.py`, `src/project_history.py`,
  `src/project_history_evidence.py`, `src/today_context.py`: reuse the existing
  typed envelope, distinguish current Notion text from historical Codex reports,
  and remove the instruction that absence of a separate project snapshot means
  other supplied sources are absent. Codex entries retain Codex identities.
- `src/static/app.js`, `src/static/native-brain-dump.js`: accurate daily-mode
  status, optional source/preview disclosure and one-time Notion controls.

## Verified versus not yet verified

| Part | Evidence |
| --- | --- |
| Combined request assembly | Synthetic native database + actual native ticket/persistence flow + mocked subscription and Notion transports. Relevant native, Codex and Notion evidence share one request hash. |
| Revocation, expiry, unavailable sources | Focused regressions preserve user words, refuse stale requests and omit unavailable Notion pages instead of silently reusing older pages. |
| Notion account available in this Codex chat | Live read-only get-self/tool-access, ACC search and ACC page fetch succeeded. Workspace: `886ce37f-520f-45a7-aedf-c40b036ff0ff`, “business mind's Notion”. Search also returned the PEOPLE Networking Tracker and Master Launch Checklist. No pages were changed. |
| ACC's separate Notion OAuth session | **Connected and live-verified** for the approved workspace after founder sign-in. Existing Codex connector credentials were not copied. Actual question-specific retrieval is tested by the founder's next Send. |
| Live Codex hook delivery | **Installed, trusted and enabled**, confirmed through supported hooks/list. A genuine callback from a supported Codex session remains unverified. A historical bootstrap does not establish live delivery. |
| GPT response with all new sources | **Not tested live.** No inference was submitted on the founder's behalf. The earlier successful subscription reply is historical proof of that backend only. |

Final focused verification: **95 Python regressions passed**, including the
actual owner HTTP/ticket path, the live-publisher HTTP route under simulated
development edits, mocked subscription/Notion transports, startup non-collection,
source isolation/revocation, PKCE and a synthetic Windows DPAPI round trip.
**31 browser regressions passed**, including simple daily Send, preserved drafts
and optional one-time Notion setup. Loopback fixture tests ran as the normal
Windows user outside the socket-restricted sandbox; no production service or
store was used. These checks do not establish live OAuth or installed hook delivery.

## Exact conditional activation package

Prepared by `tools/prepare_daily_context.py`, originally inside the ignored
workspace review directory. The approved copies have now been installed in the
versioned controls described above; the review drafts remain historical.
The final package is `.test-tmp/daily-shared-context-20261031/review-r3/`.
Earlier r1/r2 review drafts are superseded.

Exact final plan SHA-256:
`b73fc240f94f00ae71442c9823b3146362d135e5188fb793e942ec00de578200`.
Manifest SHA-256:
`784e0cc6606d1a09600baff31220c2891836232bfa59312687e024b535aded7e`.
Runtime code-map SHA-256:
`b20cf5de0bf4003a304bbda3e3f639bdb15ba01cb9b2d0c60b554dde9171b8e8`.
The 14-file review package and all four proposed receipt copies were mechanically
validated before the approved activation. Preservation results are recorded above.

- Target controls: `C:\Users\Vaibhav\Documents\ACC-Private\access\daily-context-20261031-r1`.
- Existing source manifest: `bac7d2a16a04ebca0420b7cc3f2f624173781095c2d1425cc224337a172cf7ed`.
- Consumer: `native-later`, logical project `history` /
  `c3be0a7e-e345-474e-8142-b49c8dbd5882`. This logical link does not authorize
  historical BUILD content or any other owner's conversations.
- Codex source `acc-codex-daily-20261031-r1`, revision 1, purpose
  `today_project_context`, registered project
  `b66ac642-e2d7-48df-b1f5-e36add6f9bd1`, exact current integrated worktree.
  `acc-posts-v1` is excluded, not silently reassigned.
- Notion source `acc-notion-daily-20261031-r1`, revision 1, same purpose/consumer,
  exact workspace above. New credential file:
  `C:\Users\Vaibhav\Documents\ACC-Private\credentials\notion-acc-context-r1.dpapi`.
- Both new grants expire **29 November 2026, 23:59:59 IST**, matching the existing
  daily allowance. They are new explicit proposed grants, not extensions of the
  old one-shot Git/business permissions. In-app source disconnect is durable and
  retains original records; reconnecting a revoked grant needs a new reviewed
  revision rather than silently undoing revocation.
- The subscription keeps its account, runtime configuration, model, original
  allowance identity, cap and expiry. Activation must carry forward **all current
  spent/prepared/revoked ticket state** under the existing ledger lock. It must
  never reset the spent count or start a fresh spending allowance.
- Four new receipt copies repin only the 17 listed reviewed dependencies.
  Only `native-later` adds `project_history_write` and the four existing
  project-history tables/index/append-only triggers. Schema version stays 9.
  The exact additive SQL and expected before/after schema hashes are in the plan.
- Bootstrap: one already-retrieved final report from this integrated Codex chat,
  original thread/turn/message IDs and original turn-start date retained. It is
  explicitly historical, incomplete, Codex-reported evidence. No new chat-history
  retrieval or Gita import is needed or included.
- Project-local hook target: `.codex/hooks.json`, currently absent. The existing
  `.codex/config.toml` is hash-bound and preserved. Official Codex review/trust
  of the exact new hook definition is required; private trust storage is not edited.
  Its command runs the exact versioned publisher copy in the new control directory,
  with the publisher/source/manifest hashes pinned in the reviewed definition.

The activation plan defines **one guarded local restart** at 127.0.0.1:8012:
fresh exact service identity, receipt/source/backup/ACL and dependency checks;
quiescent allowance-lock protection with no active sent/preparing AI request;
verified fresh native-later backup; one additive transaction; preservation of
every old row/object and other three database byte hashes; copied ledger state;
exclusive versioned controls/hook installation; guarded start and read-only
delivery verification. Any mismatch stops the operation, with no automatic retry.
Old receipts, permissions unrelated to the added selected-owner scope, backups,
expired source grants, credentials, worktrees and existing workstreams remain.

After that approval, the founder connects Notion once through its official
consent screen, and reviews/trusts the Codex hook through the supported client.
Notion's OAuth `default` scope can be broader than read-only; ACC enforces its
four-tool read-only allowlist itself and never exposes the token or client to
the model. No API key is needed for this connection.

## Practical limits

Codex events cover supported local prompts and final replies after installation;
they require the local ACC service to be running. Delivery failures produce a
warning, with no automatic retry or journal fallback; they do not attest every
tool action, cloud-only chats or full past history. Notion reads happen
on Send, with bounded search/fetch results and source/index limitations; no idle
polling, public webhook endpoint or instant whole-workspace mirror is claimed.
All saved ACC source history stays local; each AI request uses relevant bounded
excerpts rather than copying every source into every prompt.

Gita is excluded from this release. Previously staged Gita material is left
untouched and disconnected. No live Git capture, verified business outcomes,
automatic publication/contact, new BUILD execution authority, or new POSTS/LEARN/
PEOPLE provider grant is introduced. Existing capabilities and data are retained.

Subscription inference still requires the founder's Send. Usage warnings and
verified-limit stops remain; no API-key fallback, upgrade, credit purchase,
automatic resubmission or agent-submitted test conversation is authorized.

Official interfaces: [Codex hooks](https://learn.chatgpt.com/docs/hooks),
[Notion custom MCP client](https://developers.notion.com/guides/mcp/build-mcp-client),
[Notion tool availability](https://developers.notion.com/guides/mcp/mcp-supported-tools).
