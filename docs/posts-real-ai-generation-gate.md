# Real-AI Short Posts: bounded evaluation gate

October 25, 2026. **Implemented and mocked-tested. Paid calls remain DISABLED.**
No real credential access, provider call, genuine-source selection/transmission,
database migration, process restart, commit or other-worktree change occurred.

Work remains uncommitted on codex/acc-posts-phase4b-integration. The existing
shared preview at <http://127.0.0.1:8012/#posts> remains offline/scripted.
The accepted integration and founder browser acceptance were not repeated.

## Proposed evaluation boundary

| Setting | Enforced/configured value |
| --- | --- |
| Endpoint | OpenAI Responses, fixed HTTPS api.openai.com:443/v1/responses |
| Model | gpt-6.1-sol only; low reasoning; default/standard service tier |
| Attempts | **One total**, atomic SQLite admission, durable across restart; failures/timeouts remain spent |
| Output | **2,400 tokens including reasoning**, API max_output_tokens; reject incomplete output |
| Input | **15,904 UTF-8 bytes** for the entire serialized request, enforced locally; no silent truncation |
| Conservative token allowance | Serialized bytes + 4,096 framing allowance, at most **20,000 estimated input tokens** |
| Highest estimated spend | **$0.124 USD before taxes/price changes**, assuming $5/M input/cache-write and $10/M output |
| Ordinary uncached-rate estimate at those ceilings | $0.064 USD using $2/M input and $10/M output |
| Price policy | Verified October 25; expires November 1, 2026 and then blocks live activation/transmission |
| Other boundaries | store=false; no tools/search, prior-response chain, redirects, proxy use, automatic retry, repair request or fallback |

Capabilities and prices were checked against [official model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-sol),
[pricing](https://developers.openai.com/api/docs/pricing) and [reasoning guidance](https://developers.openai.com/api/docs/guides/reasoning).
Standard input/cached/output rates are $2/$0.10/$10 per million; the estimate uses
the higher $5/M extended cache-write rate for all input. The estimate is:
20,000 × $5/M + 2,400 × $10/M = $0.124.

The byte limit, attempt count and output cap are enforced. The input-token allowance
and dollar amounts are **conservative estimates**, not a tokenizer result or an
OpenAI-enforced dollar billing cap. Already billed work cannot be recalled.
Unexpected reported usage beyond the conservative token ceiling rejects outputs.
Actual input/output/cache/reasoning usage is recorded when returned; missing usage
is unknown, not zero. Model/account access and actual billing are not yet verified.

## Data exposure and writing quality

After separate approval, only the reviewed payload may leave:
selected conversation ID; selected USER-message IDs, original sequence/timestamps/
input methods, exact chosen quotes and code-point offsets; effective temporary
voice guidance; explicitly supplied request guidance and opted-in reviewed style;
ACC writing instructions, X-length contract and output schema.

No full conversation history, assistant suggestions, discoveries, memory, BUILD,
connected context or unselected messages are included. Approved style is labeled
style evidence, never new factual evidence. The existing UI now discloses the
exact provider JSON, selected words, guidance, model, limits and request estimate
before separate external consent. store=false does not promise zero provider retention.

The prompt requires 3–5 different source-supported ideas, authentic first-person
language, uncertainty and meaningful details. It forbids invented experiences,
stronger convictions, generic hooks, clichés and motivational conclusions.
Insufficient material returns an explanation and zero posts.

Strict JSON/schema/X validation is reused; repeated/near-identical grounding
passages are rejected. Every accepted quote must match an actual selected user
message. Atomic save preserves immutable original source attribution.
These structural checks cannot certify semantic truth, meaningful distinctness or
natural voice. Those remain untested until the separately approved genuine AI gate.

## Consent, quota and revocation

Content permission, reusable style and external transmission remain independent.
The reviewed context hash additionally binds fixed model/token/price policy and
the exact wire-payload SHA-256. Changed selections, guidance, permissions,
preferences or terms invalidate stale requests. UI changes clear review/consent.

A writing-specific database-keyed fence serializes content/preference mutations
with actual HTTPS headers/body transmission. TLS/DNS happens first without private
source bytes. Current permissions are checked again under the fence immediately
before sending. Revocation first prevents sending; an already-started send finishes
before revocation returns, then its stale output cannot save. Response waiting does
not block revocation. No SQLite write transaction spans network access.

The separate ignored evaluation ledger uses BEGIN IMMEDIATE for admission. Its
immutable policy and consumed attempt survive failures, new IDs, lost responses
and restarts. Its location derives from canonical source path/file identity;
the launcher has no quota-expansion or reset option. Manual runtime-file tampering
is outside the guarantee.

Ledger evidence contains request/context hashes, model, timestamps, attempt status,
usage and cost estimates; no key, raw source, raw provider output or raw errors.
Reported usage survives rejected output/revocation. Provider-response status and
saved batch outcome remain separate. Edit, duplicate, reopen and writing export
retain provenance and usage.

The fence supports the existing one-process ThreadingHTTPServer deployment.
The designated evaluator exclusively binds localhost port 8012; another host there
stops activation before credential access. Arbitrary additional processes/database
aliases are unsupported. The atomic ledger still fences count across connections.

## Preparation and future activation

This safe command was executed with no source, ledger or credential access:

    python -B tools/evaluate_writing_ai.py --describe

The new launcher defaults to disabled/preparation mode and never inherits a key
from environment, dotenv or the old Brain Dump process.

**Live activation requires separate founder approval.** Only then may the owner
replace the identified preview process, use its verified handoff manifest and
unchanged authoritative database, launch with --allow-live-writing, enter a key
through hidden interactive terminal input, and give exact in-product request
consent. No key is echoed, read from a file or saved. Arming/opening/refreshing/
restarting never automatically generates. Conversation replies, ingestion and BUILD
remain disabled. Ordinary run.py is not this bounded evaluation entry point.

No live launcher/process replacement was performed in this task.

## Affected files

New:
- src/writing_evaluation.py — policy, fixed request assembly, atomic ledger,
  real-provider controller, usage and idea-evidence validation.
- src/writing_dispatch.py — writing-only consent/transmission fence.
- tools/evaluate_writing_ai.py — disabled launcher, model/policy validation,
  future hidden-key input and fixed-destination network capability.
- tests/test_writing_evaluation.py — 19 synthetic/fake-HTTPS tests.
- docs/posts-real-ai-generation-gate.md — this report.

Changed:
- src/writing_generation.py — native review/model/prompt/provider/evidence hooks;
  default daily behavior preserved.
- src/writing_native.py — call those hooks, preserving schema, URLs, exact text,
  idempotency, revisions, lineage and atomic save.
- src/writing_conversations.py — fence content/preference mutations.
- src/server.py — prepare through the selected generation service.
- tools/serve_shared_writing.py — evaluation injection/notice and usage-aware export;
  default scripted host unchanged.
- tools/shared_writing_runtime.py — optional allowance for only the explicit sidecar;
  default one-database and external-network denial unchanged.
- src/static/native-writing.js — exact payload/model/limits/usage review and one-attempt feedback.
- src/static/short-posts.js — actual returned model/usage in existing provenance.
- tests/test_native_writing.js — two evaluation review/usage regressions.
- README.md — gate documentation.

No source-database migration or accepted editor/controller/BUILD changes were needed.
Existing source data, saved drafts and previous uncommitted implementation are retained.

## Focused automated evidence

**53 distinct Python tests passed** through tools/rehearsal_tests.py:

| Selection | Passed |
| --- | ---: |
| test_writing_evaluation | 19 |
| test_native_writing | 12 |
| test_writing_conversations | 9 |
| test_shared_writing | 13 |

New coverage: disabled credentials/transport, exact HTTPS payload and AI provenance,
model/byte/token limits, 8 concurrent ledger connections admitting one attempt,
restart/policy reset rejection, timeout/no retry, incomplete/HTTP/redirect/JSON/
wrong-model/repeated-evidence rejection, TLS-time revocation, transmission-vs-response
fencing, style reset, editing/duplicate/export/restart, unknown/cache usage, new-message
consent invalidation, fixed destination, guarded HTTP review/export, preparation,
occupied-port credential gating and pricing expiry. Pricing tests use a fixture clock.

All HTTPS calls and credentials were fictional; source databases disposable.
Shared-host tests were affected by service injection/runtime changes. No genuine
integration or founder browser session was repeated. Counts exclude reruns.

**27 distinct JavaScript tests passed**:

    node --test tests/test_native_writing.js tests/test_short_posts.js
    node --test --test-name-pattern="actual router" tests/test_posts.js

Eight native UI, fifteen short-post/provenance and four actual-router tests preserve
exact consent, honest AI/mock status, limits/unknown usage, escaping, retry identity,
late-input protection and failed navigation. Syntax/whitespace checks also passed.
No full unrelated test suite was repeated.

## Remaining risks and next milestones

Ready: actual selected-source provider path and durable editor, behind a disabled
one-attempt evaluation gate. Unverified: account/model access, network/latency, actual
usage/billing, genuine source fidelity, distinctness and authentic voice.
A token-limited or invalid result fails honestly and consumes the attempt;
no automatic repair or excerpt fallback pretends quality passed.

**Long Post next (plan only):** reuse saved-source permissions and voice review;
suggest grounded topic angles with message evidence; user chooses one; review and
authorize a bounded substantial draft. Persist chosen angle, usage and provenance.
Add format-specific limits and backward-compatible storage without relabeling
formats or breaking existing editor URLs.

**Newsletter after Long Post (plan only):** persist the editorial-cycle anchor and
enforce both the three-day cycle AND at least three distinct eligible authorized
Brain Dumps. Revalidate every source's permission/revision. Suggest three topics;
user chooses one; review exact multi-source payload and separately authorize one
substantive issue. Preserve attribution/usage through edit, duplicate, export/restart.
No automatic publication or learned profile.

Neither Long Post nor Newsletter was implemented here; both remain required.
