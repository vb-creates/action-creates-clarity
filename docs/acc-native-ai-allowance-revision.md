# Four-attempt private AI allowance revision — October 27, 2026

Status: revised code and focused offline verification PASS. NO API activation, credential read, provider request, genuine allowance creation/reset, database change or application restart. The existing private host remains offline at http://127.0.0.1:8012/#history. This proposal replaces the earlier eight-attempt/USD 2 proposal.

## Exact revised limits

- Model: gpt-6.1-sol, low reasoning, default service tier, fixed https://api.openai.com/v1/responses endpoint.
- Maximum FOUR provider attempts in a non-renewing window of at most 24 hours. Failed, timed-out, incomplete and ambiguous attempts consume the quota; opening, preparing or declining consent makes no provider call.
- Maximum 40,000 serialized UTF-8 request bytes, including instructions, selected context, schema and parameters.
- Maximum 1,600 generated output tokens per attempt. This includes visible text, hidden reasoning and non-visible formatting; these are not extra allowances.
- No automatic retries, redirect retries, model/tier upgrades, tools, image/audio, hosted Conversation state or connected-source access.
- Separate explicit in-app consent for the exact request before every transmission.
- Original four owners/paths/SQL scopes remain unchanged. Selected native conversation context only; no unrelated conversations or BUILD/POSTS/LEARN context.
- Durable internal estimate-reservation threshold at most USD 1.24, below the USD 1.25 estimating target. This threshold is NOT an OpenAI spending cap.

## Official-price accounting

Prices checked October 27, 2026. Per million tokens: ordinary input USD 2; cache reads USD 0.10; 30-minute writes USD 2.50; 12-hour writes USD 5; generated output USD 10.

Input categories are mutually exclusive. Cache-write rates are total rates for those tokens, not surcharges added to ordinary input. The 12-hour rate is used for every estimated input token as a conservative envelope, even though this flow leaves caching at its default 30-minute setting. No cache-read discount is assumed. Reasoning and formatting are already inside the 1,600 generated-token limit, and are not charged again in this calculation.

The existing conservative input-token estimate is the entire request-byte ceiling plus 4,096 framing tokens: 44,096 tokens. This is an estimating allowance, not a separately provider-enforced input-token parameter. The enforced input limit is serialized UTF-8 bytes; the model's billable tokenization/framing remains provider-controlled.

Per attempt:
- 44,096 estimated input tokens × USD 5 / 1,000,000 = USD 0.22048.
- 1,600 generated tokens × USD 10 / 1,000,000 = USD 0.016.
- Conservative total = USD 0.23648.

Four attempts: 4 × USD 0.23648 = **USD 0.94592 before tax**.

This is USD 0.30408 below the USD 1.25 target and USD 0.55408 below USD 1.50. No further lowering of the requested limits is needed to meet this estimating target. This is text-only, standard-tier, global-endpoint use; no tool fees, long-context premium, Fast/Ultrafast or regional-processing surcharge is selected.

Sources:
- [Official pricing](https://developers.openai.com/api/docs/pricing).
- [Prompt caching: rates, mutually exclusive categories and no surcharge/double counting](https://developers.openai.com/api/docs/guides/prompt-caching).
- [Reasoning: billed generated tokens and max_output_tokens](https://developers.openai.com/api/docs/guides/reasoning).

## What can and cannot be enforced

ACC enforces the four-attempt count, byte ceiling, transmitted output-token parameter, approved model/default tier, explicit consent, expiry and conservative estimate reservations. The fourth attempt is the last regardless of concurrency or restart. A failed/unknown-usage attempt does not replenish quota.

ACC cannot guarantee an actual dollar-denominated provider invoice cap. Estimates depend on reviewed prices and conservative token/framing assumptions; provider billing, account-wide calls made elsewhere and later pricing/account adjustments are outside ACC's control. No account-specific provider hard limit has been inspected or verified. An internal USD 1.24 estimate reservation must not be called a hard spending limit. If an unconditional invoice ceiling below USD 1.50 is required, activation must wait for a verifiable provider-side control or an explicitly accepted alternative. Lower request quotas reduce estimates but do not themselves create a guaranteed account billing cap.

## Implementation

src/native_ai.py now rejects policies above four attempts, 40,000 request bytes, 1,600 output tokens or USD 1.24 estimate threshold. Expiry is strictly at most 24 hours, without the prior extra timing tolerance. These limits and price/category terms participate in the durable policy hash, so an old higher policy/ledger cannot silently authorize new requests.

The existing locked JSON ledger atomically checks count and aggregate conservative reservations and fsyncs the reservation before credential access/transmission. Stable OS locking serializes processes; a per-path lock also serializes threads. Missing/changed ledgers fail closed. Restart never recreates one, refunds failed attempts or renews expiry. This revision does not initialize any real ledger.

Usage records now retain cache reads, both write lifetimes, ordinary input when category details are complete, and reasoning counts. List-price estimates partition input categories and count generated output once. Missing/inconsistent category details use the highest input rate conservatively. Incomplete model responses retain available usage and remain spent, even if no visible reply was produced. Provider usage is an accounting observation, not permission to exceed the request limits.

tests/test_native_ai.py and the AI fixture in tests/test_native_runtime.js were revised. No schema, SQL permission or live startup configuration changed.

## Exact focused verification

27 Python tests PASS:
python -B tools/rehearsal_tests.py test_native_ai

This includes seven concurrent executor sends admitting exactly four calls, eight separate competing processes reserving exactly four attempts, ledger reopen preserving exhaustion, fifth-attempt refusal before key/provider access, exact UTF-8 byte boundaries, output/model/tier settings, policy-limit rejection, strict 24-hour expiry, no automatic retries, mixed cache-category accounting without double counting reasoning, and usage from incomplete reasoning responses. Existing native-AI consent/revocation/source/continuation tests in that same directly affected file also passed.

4 targeted JavaScript/controller tests PASS:
node --test --test-name-pattern="armed native|AI preparation|prepared AI|failed AI" tests/test_native_runtime.js

They verify GET-only reopen, separate unchecked consent, delayed-response text preservation, escaped source review and withdrawal failure without resending. Unrelated accepted suites/founder exercises were not repeated.

Changed-source syntax passed. Logs are .test-tmp/native-ai-four-attempt-python.txt and native-ai-four-attempt-js.txt. A metadata-only GET confirmed the running host is still offline. No genuine database was opened by the tests, no real key was accessed and no paid request was made.

## Exact activation approval still required

1. Approve this four-attempt, at-most-24-hour proposal and acknowledge USD 0.94592 as a conservative estimate rather than a guaranteed bill. If only a verified hard invoice cap is acceptable, do not activate.
2. Authorize preparation of the exact private policy/metadata ledger and updated code-bound owner receipts, after revalidating current working stores/backups and preserving any intervening founder edits. Keep the existing owner roles and database permissions.
3. Authorize controlled reading of ONE explicitly named private OpenAI API project key file and API-host-only TLS egress. Key/account/model access is unverified; credentials must not be pasted into the conversation or logged.
4. Authorize ONE guarded localhost restart with those pinned approvals. No legacy run.py startup, migration or ingestion. No paid call occurs on startup; every transmission still requires the founder's explicit in-product consent.

No activation artifact or credential file was created by this revision. The live offline app and its existing records remain available.

