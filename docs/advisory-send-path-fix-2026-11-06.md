# Advisory Send path — offline implementation complete, not activated

November 6, 2026. Existing integrated worktree and founder-preview implementation.
No OpenAI/X request, real credential read, new allowance, renewal, live database
mutation/migration, service restart, deployment or merge occurred. Port 8012 and
other worktrees were not accessed. The spent first attempt was not repaired,
refunded, reset or supplied with invented retrospective evidence.

## Supported diagnosis

The original ticket has the approved request hash, `spent:true`, `status:failed`
and a reserved estimate; it has no provider response/HTTP/usage record. The server
logs retain no failure detail. The founder reports zero requests/tokens/spending
for the selected Default project. That is consistent with a pre-dispatch failure,
but does not prove where the failure happened or which project the key belongs
to. The original exception cannot be reconstructed from those records.

Confirmed code defects, reproduced offline:

1. Python's normal `socket.create_connection` can try IPv6, then another resolved
   address after connection failure. ACC's request-local permit admits exactly
   one TCP attempt. With an unreachable first IPv6 address and available IPv4,
   the original path attempts a second socket and is refused before any POST.
   This is a reproducible transport/guard mismatch, **not proven attribution of
   the historical failure**.
2. Failure handling replaces network/provider/validation/storage distinctions
   with a generic failed record, losing status, correlation IDs and usage.
3. Once the attempt is exhausted, normal Send/Try again can silently fall through
   to the local conversation route. That explains the reported offline wording;
   the real-provider failure handler itself does not create an offline reply.

The fixed model remains `gpt-6.1-sol`; the official
[model documentation](https://developers.openai.com/api/docs/models/gpt-6.1-sol)
supports Responses, structured output and low reasoning. There is no evidence
justifying a model substitution. Account/key/project access is still unverified.

## Exact changes

- `tools/founder_onboarding/advisory_transport.py` (new): the existing preview
  HTTPS transport is adapted to resolve once, select one address (prefer IPv4),
  and connect once. It never falls through to a second socket and disables HTTP
  auto-reconnect. The endpoint remains fixed to `api.openai.com:443` and
  `POST /v1/responses`; TLS verification, the 60-second timeout, bounded response,
  no proxy/redirect/SDK retry, and the existing consented key fence remain.
  The body must match the exact reviewed SHA-256 and 32,000-byte limit before
  transport. A random non-personal `X-Client-Request-Id` correlates each attempt.
- The same module provides an allowlisted send trace and safe errors. No exception
  message, authorization header, key, prompt, source excerpt or model prose is
  retained in transport diagnostics. IDs, HTTP/provider status, known error codes,
  bounded token counters, numeric OS error codes and fixed stage/kind labels are
  retained when available. Unknown/malformed metadata is omitted. Official
  [request debugging guidance](https://developers.openai.com/api/reference/overview)
  documents provider and client correlation IDs.
- `tools/founder_onboarding/conversation_ai.py`: preserves trace metadata in the
  existing locked allowance JSON and selected conversation failure/success
  diagnostics. No schema changes. `status.last_attempt` exposes the safe report
  only through existing owner-scoped routes. Consent, exact hash/context,
  attempt/user IDs, pause, correction epoch and revocation fences still apply.
  The attempt remains durably spent before transport, including ambiguous failure.
  Reports never replenish it. The send fence retains its lock; trace writes flush
  outside that fence rather than recursively acquiring its OS lock.
- Provider usage is recorded before reply persistence, so a SQLite/save failure
  no longer erases available provider evidence. A commit followed by a retrieval
  error is checked by the exact owner/thread, preceding user turn and random
  request ID. An already committed reply is returned without another insert or
  provider request. Unconfirmed persistence remains explicitly failed/unknown.
- `tools/founder_onboarding/evaluation_ui.py` (new): a bounded preview-only adapter
  of the existing native JS. Normal Send/Try again refuses an unavailable research
  evaluation and keeps the draft. Explicit local-only saving remains available.
  A details section shows safe attempt status and available IDs/tokens; it never
  treats a reserved estimate as an invoice. Unexpected source seams fail closed.
- `tools/founder_onboarding/runtime.py`: serves that adapter only for the armed
  research evaluation, using the existing native composer and reply display.
  No shared static UI or global owner route was changed.
- `tools/founder_onboarding/real_evaluation.py`: connects the existing controller
  to the observed preview transport and pins both new modules as dependencies.
  The old frozen-request, key, owner, pricing-expiry and one-attempt controls are
  not broadened or renewed.
- `tests/test_advisory_send_path.py` (new): focused transport, real HTTP serializer,
  actual Send-route, persistence, security and UI-routing tests.

No `src/` file changed. The shared provider/UI and 99-file production code map are
unchanged. The 81-source/102-method catalog remains intact with its review statuses.

## Execution and reporting path

1. Existing browser Send requires the exact preview and explicit checkbox; its
   backend requires `consent:true`, selected owner, ticket and request hash.
2. Existing policy/context validation and bounded serialization run before spend.
3. Exactly one attempt is reserved durably. An interrupted process remains spent
   and conservatively unknown; no automatic resend or refund is inferred.
4. The existing fixed-host scope admits DNS and one pinned TCP connection only
   during the authorized send. Default TLS/SNI verification precedes key loading.
5. The locked fence revalidates authority/context and loads the dedicated key.
   Only then can the fixed POST begin. A write failure is conservatively unknown.
6. Headers/status and bounded safe metadata are retained. The reply must satisfy
   the existing model, structured-output, provenance, authenticity and no-external-
   action contracts before the same owner conversation can receive an assistant turn.
7. Reply save remains atomic and bound to the original attempt/user/correction
   epoch. The existing response handler returns that same conversation for display.

| Outcome | Meaning |
| --- | --- |
| `blocked_before_dispatch` | Caught failure before starting the HTTP POST, including connection/TLS/key/guard refusal. It does not claim no DNS/TCP activity occurred. |
| `dispatch_outcome_unknown` | POST writing started, response is unavailable, or the process was interrupted after reservation. Never assume safe to resend. |
| `provider_error` | An explicit non-200 HTTP status or failed provider response is available. |
| `provider_response_rejected` | An incomplete, invalid or contract-violating response could not become saved advice; available usage remains recorded. |
| `provider_succeeded_persistence_failed` | Provider completed, but saving/confirming the validated reply failed. |
| `response_saved` | The exact assistant response is confirmed stored in the selected conversation. |

These are transport/storage evidence, not external-action completion, invoices,
customer findings or approval of pending research methods. No raw failed response
or private prompt is copied to the ledger.

## Focused test results

`C:\Python314\python.exe -B -m unittest tests.test_advisory_send_path -v`

**15 tests passed in 50.758 seconds.** The timeout double was then adjusted to
avoid a standard-library destructor warning; the two affected timeout/audit tests
passed again in 4.458 seconds. Final Python and generated-JavaScript syntax passed.

- Real owner-scoped review/Send routes: unchecked consent refuses without key or
  transport; checked exact request serializes to the fixed endpoint and stores
  one mocked model reply with safe IDs and usage. GET status exposes success;
  duplicate Send refuses and no user message or completion receipt is duplicated.
- Reproduces the original dual-stack fallback/one-connection conflict; the fixed
  transport chooses one IPv4 socket and makes no fallback/retry.
- Connection failure, TLS rejection and credential refusal are caught before
  POST. Write/response timeout is unknown, never silently turned into offline advice.
- HTTP401 and HTTP429 retain safe status/request/error-code metadata while hostile
  key/prompt-looking error messages never enter the receipt or user error.
- Provider success plus SQLite failure retains usage and the original user turn.
  Commit-then-error recovers the exact saved reply without a second insert/send.
- Incomplete output retains usage/reason but saves no partial advice. Owner and
  changed-context checks refuse before transport and leave the allowance unspent.
- A child process uses the actual unchanged audit guard, real `http.client` HTTP
  serialization, and fake DNS/TCP/TLS endpoints. The mock exchange succeeds while
  wrong host/port, unpinned address and unconsented DNS/connect/key-open events
  remain refused. No OS egress or credential file read occurs.
- Node executes the actual adapted Submit/Send functions: exhausted normal Send/
  retry refuses, missing checkbox refuses, and the unsent draft stays unchanged.

No broad accepted suite was repeated. All test stores were disposable fixtures;
mock TLS is not evidence of real network connectivity or certificate-chain success.

## Preservation and next real evaluation

Final read-only artifact checks confirmed:

- The old ledger still equals the original failed ticket plus its original
  `spent:true`, `status:failed` and reserved estimate. No new report was written
  retroactively into it; no allowance or attempt was created/reset/renewed.
- Installed review digest remains `c1a8a737fa67c2be3bf4d87a8c6e9dedebf5a97d6401c2483c6179cc39ecc3a2`.
- Original 16,629-byte request SHA-256 remains
  `bbe1e5cb0ef4955a95feef0c6e25ea18c6da9a42d91eda48c302c970324b30bb`.
- Shared native provider/UI hashes and the production map still match the review.
  Catalog counts remain 81/102 and the catalog hash matches the original selection.

The running preview was not restarted, so the corrected Python/UI adapter is not
claimed live or founder accepted. No new outbound permission is required by this
code: the existing one-connection, fixed-host permission is retained and narrowed
to a deterministic single socket. No firewall, proxy, DNS or broad access change
was made or silently enabled. Real OS egress, credentials, project/model access,
and advisory quality remain unverified until an explicitly authorized live test.

**One next authorization:** prepare one fresh exact-request evaluation for the
corrected code and current saved context, with a new separately reviewed one-attempt
allowance and pricing/expiry. The prior November 5 allowance is spent and expired;
it cannot be reused. No allowance or activation bundle was created in this task.
Any eventual 8023 restart and paid send still require their explicit approval and
the founder's in-app consent. The full engineering playbook remains unavailable
locally; no claim of reading it is made.
