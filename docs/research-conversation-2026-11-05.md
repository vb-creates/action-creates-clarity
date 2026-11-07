# Source-grounded conversation evaluation — November 5

## Running preview

The founder explicitly approved enabling the synthetic fixture with one guarded
8023 restart. It is now running as **PID 38956**, Python `C:\Python314\python.exe`,
with the prior exact isolated `--resume` folder plus
`--research-conversation-fixture`. Open **http://127.0.0.1:8023/onboarding** once
in the founder's usual browser to renew the private session, then continue to
**http://127.0.0.1:8023/workspace#today**. The agent did not claim the new browser
session or enter founder messages. No founder acceptance is claimed.

The exact old PID 27924, launch arguments, protected folder, four owner receipts
and unchanged 99-file production map were verified. All four stores had zero
thinking/finalizing responses; existing database/sidecar files were pinned
read-only during the supervised stop. Twenty file checksums matched across
that stop. After startup, all sixteen database/WAL/receipt/recovery files checked
still matched; SHM reader-lock bookkeeping was excluded from the post-start
comparison. The health endpoint returned 200, fixture true, real model false,
live databases unused. Startup stderr was empty.

The previously documented **forced-stop preview limitation** remains: these
metadata/pin checks are not an authoritative HTTP request drain and do not prove
a general lossless cutover. This was the specifically approved isolated preview
restart, not execution of the production maintenance/cutover procedure. Port
8012, its process, real owner stores, hooks and permissions were untouched.

One-off restart metadata and guard script are under `.test-tmp/` with prefix
`research-preview-restart-20261105`; they contain checksums/status, not conversation
content or credentials, and are not an application maintenance framework.

## Implemented boundary

This is an executable adapter inside the existing isolated founder preview,
not a second conversation UI. It reuses the native composer reached through
Speak to me, Type to me and Chat with ACC. Speak still starts the existing
local briefing and optional browser speech; it does not automatically call a
model. A typed question uses the existing save → exact request review →
explicit consent → send → durable native assistant-turn path.

The current live Notion Blueprint, Intelligence Playbook, TODAY specification,
marketing/onboarding decisions and Master Launch Checklist were read through
the connector. The checklist returned older October 29 launch evidence; it
does not independently prove current readiness. The full engineering playbook
is unavailable locally and was not read. Existing repository instructions and
November 5 implementation/evaluation reports supplied local engineering evidence.

No catalog ingestion or selector rebuild occurred. The existing 81-source /
102-card snapshot remains `2026-11-05.r1`, catalog SHA-256
`c8aff16f1a924be9cc28dca6bbe620699f4e8a348708d8392a18ea492cd17605`.
All currently pending methods remain research-evaluation proposals. Unresolved
or unsupported cards cannot be supplied as teachings.

## Changed files

- `tools/founder_onboarding/conversation_ai.py`: bounded adapter over existing
  NativeAI preparation, allowance ledger, owner checks, request matching,
  revocation, response validation and owner-native persistence. Includes a
  clearly labeled synthetic provider, plus a real-provider adapter disabled
  by default. Fixture and real policies/transports cannot be mixed.
- `tools/founder_onboarding/static/conversation-request.js`: invokes the existing
  selector for the actual question and attaches its snapshot/question hashes
  and at most three candidate IDs to the existing prepare request.
- `tools/founder_onboarding/static/compact-today.js`: passes that decorator into
  the existing native composer. Existing save/refresh failure separation remains.
- `tools/founder_onboarding/runtime.py`: optional fixture wiring, authenticated
  script delivery, fixture-specific disclosures in the original composer,
  and content-free health flags. No real-provider CLI switch was added.
- `tests/test_research_conversation.py`: disposable four-owner fixtures and the
  actual selector/composer API contract, with no external model or X calls.
- This report, the prior intelligence report cross-reference and README.

No production `src/` file, schema, live receipt, hook, MCP binding or provider
permission changed. Production code pins are unchanged. No original conversation
is rewritten and no AI prose creates completion receipts or approvals.

## Request construction and traceability

The server revalidates selected owner, current catalog, saved question hash,
source usability, relevance and capability/evidence prerequisites. The browser
selection is not authorization. Reopening an exact request reuses its durable
ticket without another user turn; spent/interrupted requests never auto-retry.

The request contains only:

1. ACC instructions and strict response schema.
2. At most eight recent turns of the same conversation. Older included turns
   are bounded to 1,000 characters with excerpt flags; latest words are preserved.
3. Existing owner-scoped reviewed discoveries, confirmed goals/interests, saved
   plan baseline, effective objective, four recent notes/decisions, six pending
   activities, four user-confirmed outcomes and three completion corrections.
4. At most three short source-grounded principles, applicability, adaptations,
   evidence quality and limitations, explicitly marked research evaluation.
5. Explicit unknowns and absent external/tool capabilities.

The total serialized request is capped at 32,000 UTF-8 bytes; exceeding it fails
closed after preserving the user's raw message. No whole catalog, full transcript,
other-owner history, X fetch, credentials or arbitrary file content is included.
Missing context is not filled with assumed facts. A newer user correction is
available on the next turn; the existing effective sprint correction also
overrides the dated plan baseline without rewriting it.

The exact request is reviewable in the existing composer. Internal per-reply
diagnostics retain the request hash, source links/attribution, card/source hashes,
selected method IDs and approach references actually reported as used. Normal
reply text uses ACC branding and anonymous approach references. Structural
validation rejects unknown references, internal-ID/name leakage and prohibited
action/proposal fields; semantic truth and advice quality still need genuine
model evaluation and founder review.

## Fixture versus real AI

The opt-in flag is `--research-conversation-fixture`. It uses the SAME native
conversation routes and storage, but responses begin **Synthetic provider
fixture — not AI.** They prove request construction, state continuity, control
flow and persistence, not intelligence or authentic prose quality.

It creates separate zero-dollar fixture metadata only in the existing protected
preview folder: `research-fixture-policy-r1.json`, ledger and stable lock. Maximum
30 attempts, explicit 24-hour expiry, no automatic renewal/reset. It never reads
a key, invokes model subprocesses or opens external connections. Existing
allowances are not consumed or replaced. Production 8012 remains untouched.

Connected existing routes:

- `GET /api/brain-dump/threads/<id>/ai`
- `POST /api/brain-dump/threads/<id>/ai/prepare`
- `POST /api/brain-dump/threads/<id>/ai/send`
- `POST /api/brain-dump/threads/<id>/ai/revoke`

The existing browser cookie, exact loopback Host/Origin, explicit owner/manifest,
pause/resume and native write controls remain required. No detached chat is added.

## First genuine model test — not authorized or run

Reuse the existing OpenAI Responses transport and **gpt-6.1-sol**, not a new
provider stack. Proposed limits: one attempt, 32,000 wire bytes, 1,200 output
tokens including reasoning, reasoning low, default service tier, `store:false`,
no tools/background processing/automatic retries, exact preview and consent.

Current official model documentation lists $2/M input and $10/M output tokens.
The existing conservative reservation formula uses a $5/M input/cache ceiling
plus 4,096 framing tokens: `(32000+4096)*5/1e6 + 1200*10/1e6 = $0.192480`.
Propose **US$0.20 for one attempt**, not a promise of a hard provider invoice cap.
The ordinary-input estimate at the documented rate is $0.084192. No tools or
other endpoints are proposed.

Provider privacy: API data is not used for training by default; ordinary abuse
monitoring can retain data for up to 30 days. `store:false` disables response
application-state storage, not all retention. Prompt caching can retain encrypted
key/value tensors for up to 24 hours. No organization-specific Zero Data Retention
approval is assumed. Local source trace and conversation persist in the existing
owner store; requests never include credentials.

Primary references, checked November 5:

- https://developers.openai.com/api/docs/models/gpt-6.1-sol
- https://developers.openai.com/api/docs/guides/your-data

Real sending remains blocked by all of: default `real_armed=False`, no real
controller installed in the preview, the existing pricing authorization expiring
November 1, and the preview's outbound/credential audit fence. This work did not
renew pricing, read a credential, widen networking or create a paid allowance.

Separate authorization needed: **one gpt-6.1-sol Responses request, selected
founder-test owner and exact reviewed request hash, the above data/privacy and
limits, maximum estimated allowance US$0.20, explicit expiry within 24 hours**.
Before sending, a reviewed versioned pricing/allowance contract and a narrowly
scoped preview transport/credential binding must be prepared and authorized.
Do not bypass the old expiry or simply set a flag. Request review plus its consent
checkbox is also required; this report is not permission to spend.

## Focused verification

`python -B -m unittest tests.test_research_conversation -v`: **14 passed**.

- Returning user uses actual confirmed completion and pending activities.
- Authentic writing question carries the genuine synthetic observation and
  source limitations, without a fabricated post or imitation.
- Networking selects a relevant source approach only with supplied public
  reference; no X request or invented relationship.
- Several unconfirmed tasks remain unchanged by assistant prose.
- A 60 → 90 day correction persists into the following turn; baseline stays 60.
- Unsupported method is refused; insufficient evidence has an honest path.
- Wrong owner, missing exact consent, changed context, paused conversation,
  revoked attempt, oversized context and invented provider references refuse.
- Exact prepared ticket survives controller reopening; repeated send cannot
  duplicate a reply. Provider failure remains spent and preserves raw words.
- Fake-socket HTTP requests verify the existing authenticated route wiring,
  Host/Origin/owner gates, injected script and fixture disclosures, prepare,
  send and duplicate-send refusal. No alternate app/server was launched for tests.

Not verified: genuine model reasoning/prose, semantic factuality, real-model
latency/cost/retention configuration, speech quality, microphone transcription,
or founder acceptance. No broad accepted suites were rerun.

Founder exercise after the approved preview-only restart: open onboarding in
your usual browser, return to TODAY, use Type to me, ask “What should I work on
today?”, inspect the exact local request, consent to the **synthetic fixture**,
then correct the sprint and ask again. Confirm the same saved conversation uses
the correction while pending/completed task state remains unchanged.
