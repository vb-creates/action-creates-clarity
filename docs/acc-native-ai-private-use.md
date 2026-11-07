# Native Brain Dump AI in the integrated private ACC app — October 27, 2026

Status: code-only implementation and focused offline verification PASS. Real-provider activation, credential access, paid requests and AI quality acceptance are NOT performed. The existing genuine host at http://127.0.0.1:8012/#history remains running in its prior offline mode; it was not restarted or reconfigured.

Roadmap: [ACC Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6). Its older integration notes are historical; the founder's later four-owner/private-storage approvals govern this milestone. No checklist completion state was changed.

## Reused functionality

The actual native V2 conversation prompt, strict JSON schema/parser, grounded tentative discoveries, reviewed corrections, bounded context selector and source offsets are reused. NativeBrainDumpStore retains the original conversation/message IDs, sequence, timestamps and exact words. User messages commit before response processing. Attempt IDs/latest-user fences and discovery-review epochs prevent late replies overwriting newer state. Failed responses can be retried without adding a second user message. Pause/reopen/history and existing browser draft/navigation recovery remain intact.

The existing OpenAI Responses integration already provided native prompt/schema assembly and response parsing, but the guarded private host deliberately denied its global provider functions and outbound traffic. The new path does not enable the global processing.ai_enabled flag or reuse generic daily/BUILD context.

## Implemented now

- src/native_ai.py: dedicated native-only executor, explicit reviewed-request transmission consent, lazy credential reading, fixed HTTPS transport, usage/model/source metadata and a bounded durable allowance.
- src/native_brain_dump.py and src/brain_dump_discoveries.py: optional current-thread-only context and reviewed-discovery scope; existing callers retain their prior defaults.
- src/owner_routes.py: optional AI status, prepare, send, ticket withdrawal and allowance withdrawal routes. Explicit owner/manifest headers, local Host/Origin checks, strict JSON and existing native_write scope remain required.
- tools/private_owners_runtime.py: default remains deny-all external traffic. Only an explicitly approved native allowance can open a thread-local network window for API-host DNS and its resolved addresses on port 443. Other requests/threads, hosts, ports, provider functions, source ingestion and unlisted SQLite files remain denied.
- tools/private_acc.py: separately approved optional native policy flags. Missing/mismatched policy approval or owner manifest fails before credential access. Existing startup without these flags stays offline.
- src/static/native-brain-dump.js and src/static/app.js: the existing conversation page gains optional local-save/context-review, explicit transmission consent, AI send and withdrawal controls. It retains local-only saving, namespaced recovery and unsent text. Reopening a pending request performs GET only.
- tests/test_native_ai.py and tests/test_native_runtime.js: targeted mocked/offline regressions.

No owner SQL permissions were expanded. No schema or feature-version changes are necessary. Native assistant text, model, API usage and source-reference diagnostics use existing conversation_turns fields; discoveries use existing native tables. Conversation memory, POSTS source authorization, voice preferences and external transmission permission stay separate.

## User flow after separate activation approval

Open/start a native conversation in either approved native owner. Enter words and submit to save locally and prepare a request. Review the exact selected messages/excerpts and reviewed discovery wording. A separate unchecked consent control must be approved before Send this request to OpenAI. Saving or preparing does not call a provider.

The request includes only the selected conversation's bounded context, original message IDs/sequence/timestamps/offsets, the full latest submitted message, relevant reviewed discoveries sourced entirely from that conversation, and ACC's conversation contract. Other conversations—even in the same owner—are excluded. Internal global review counters are not transmitted. Older content remains stored in full but selected context is bounded: up to 12 recent turns plus up to eight relevant older user excerpts. The UI discloses excerpts and omitted recent-window turns. Insufficient request space produces an honest failure instead of silently clipping the latest words.

AI replies pass the existing native parser and grounded-discovery checks, then save atomically with their model, usage, request hash and exact source references. A discovery is optional and remains tentative until reviewed. Corrections are preserved as newer user words/review history, never overwrites of original messages. Opening/refreshing/restarting never sends a provider request.

Withdrawals and changed attempts/context/reviews fence transmission and saving. Failed or ambiguous requests remain spent; no automatic retries or automatic offline replacement are made. An explicit retry uses the already saved user message. A committed SQLite reply remains a success even if subsequent allowance-completion bookkeeping fails, because its reservation was durable beforehand.

## Proposed private-use allowance — NOT activated

**Superseded allowance revised October 27:** the earlier eight-attempt/USD 2 proposal is withdrawn. Current proposal is four attempts over at most 24 hours; conservative total USD 0.94592 before tax, with an internal estimate-reservation threshold of USD 1.24. Neither figure is a guaranteed billing cap. See acc-native-ai-allowance-revision.md for current categories, verification and activation terms.

- Provider/endpoint: OpenAI, POST https://api.openai.com/v1/responses, fixed TLS host/port, no redirects, proxy inheritance, tools, hosted Conversation objects, ingestion or extra provider requests.
- Model: gpt-6.1-sol, reasoning low, service_tier default, store false, automatic retries 0. Returned model must match; no silent model substitution.
- Scope: only native-early and native-later, each retaining its own data. Every actual request additionally requires selection of its conversation and explicit approval of that exact request.
- Maximum 4 provider attempts shared across the allowance, including failures/timeouts. Expiry within 24 hours of issuance; pricing must still be valid. No automatic renewal/reset.
- Request wire ceiling 40,000 UTF-8 bytes; conservative token bound adds 4,096 framing tokens. Output ceiling 1,600 tokens, including reasoning. Oversized sources are saved locally and refused for transmission.
- Current standard list rates: USD 2/input million and USD 10/output million tokens. Cache-write rates can be higher; the implementation conservatively allows USD 5/input million. Maximum estimate: ((40,000 + 4,096) * 5 + 1,600 * 10) / 1,000,000 = USD 0.23648/attempt; four attempts = USD 0.94592 before tax, below a USD 1.24 internal estimate-reservation threshold. These are conservative estimates, not a provider invoice or account-wide billing guarantee.
- Pricing checked October 27; configured validity ends November 1. Recheck pricing before activation. [Official pricing](https://developers.openai.com/api/docs/pricing), [model/structured-output support](https://developers.openai.com/api/docs/models/gpt-6.1-sol).
- Requires a funded OpenAI API project with access to this exact model and an API key in a private explicitly approved local file. No key, .env values, account balance or model access was inspected. No availability/billing probe was made.
- API input is not used for training by default. store:false is not zero retention: standard abuse-monitoring retention may be up to 30 days, and prompt caching has separate retention. No account-specific Zero Data Retention entitlement is assumed. [Official data controls](https://developers.openai.com/api/docs/guides/your-data).

Allowance policy binds the exact owner manifest, model, owners, limits, expiry, ledger path and key-file path. Its approval digest is SHA-256 of Policy.terms(), not merely the raw JSON file. The metadata-only JSON ledger and stable OS lock live outside the four application databases; no fifth application database or migration is introduced. It stores hashes, IDs, statuses, timestamps and usage, not source text, prompts, replies or credentials. Reservation is fsynced before provider access and serialized across threads/processes. A missing or changed ledger fails closed. Only the explicit first-time initialization flag may create one; it refuses an existing ledger/lock and cannot reset spent attempts.

## Original implementation verification

PASS: 25 Python tests — 21 new native-AI cases plus four directly affected existing native/context/private-runtime checks. Command:

python -B tools/rehearsal_tests.py test_native_ai test_native_runtime.NativeRuntimeTests.test_real_native_request_assembly_uses_native_prompt_parser_and_bounded_saved_context test_native_runtime.NativeRuntimeTests.test_review_during_response_invalidates_stale_discovery_epoch test_owner_routing.OwnerRoutingTests.test_four_store_runtime_denies_unlisted_databases_credentials_and_providers test_owner_routing.OwnerRoutingTests.test_actual_four_owner_startup_is_migration_free_and_requires_explicit_selection

PASS: node --test tests/test_native_runtime.js — 18 JavaScript checks, including four new AI controller checks.

Coverage includes actual owner HTTP routes with mocked transport, explicit consent before key loading, current-thread grounding, full latest message, stored corrections and same-ID continuation after reopen, failed-request persistence/retry, duplicate suppression, atomic cross-thread/process budgets, request/allowance withdrawal, withdrawal during prepare/in flight, stale attempts, returned-model/output/source validation, fixed transport without redirect retries, endpoint/port/thread isolation, honest completion-bookkeeping failure, strict offline defaults and existing editor/navigation/recovery protections. All databases were constructed synthetic fixtures; all provider transports/key readers were mocked. The tested source/permission contracts are real; generated prose is mocked and is not AI-quality evidence.

Python and JavaScript syntax plus Git whitespace checks passed. Evidence logs are ignored .test-tmp/native-ai-private-use-python.txt and native-ai-private-use-js.txt. Three metadata-only GETs confirmed that the existing genuine host still reports offline mode, its original four-owner manifest and no native AI capability. No private conversation contents were fetched for this implementation.

## Remaining gate and precise next approval

The four-attempt revision report supersedes the older numerical allowance above. No real allowance ledger has been issued or reset. The existing model, per-request byte/output ceilings, separate consent and owner boundaries remain unchanged.

No broader database permission, migration, source import or cross-worktree dependency blocks this implementation. Live activation still needs founder approval for the exact small allowance above; controlled access to one private API-key file; native-only API egress; and one guarded restart with updated code pins and policy digest. Current receipt hashes deliberately cannot authorize a fresh startup of changed code; do not loosen those checks or use run.py. Retain all owner paths/scopes, verify current data/backups before the restart, and preserve any founder edits made during current private use.

After that approval, prepare fresh backups as needed, issue the updated code-bound access bundle and exact policy/ledger in private storage, verify key-file/ledger ACLs without printing secrets, then start through serve-owners with --native-ai-policy, --approve-native-ai and (only for first issuance) --initialize-native-ai-ledger. The new host still makes zero provider calls on startup; the founder's in-product exact-request consent is required for each transmission.

Real model/account access, response quality and relevance remain unverified. Bounded retrieval cannot promise complete semantic memory; no such claim is made. BUILD mutations, POSTS generation, LEARN providers and connected ingestion remain disabled. No manual founder acceptance exercise or writing-quality test is requested in this milestone.

