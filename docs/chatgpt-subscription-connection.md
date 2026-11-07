# ACC ChatGPT subscription connection — October 30, 2026

For the subsequent verified preparation and exact pending first-use package, see
[First subscription conversation](subscription-first-use-2026-10-30.md).
For the founder's failed attempt and subsequent staged protocol correction, see
[Subscription runtime repair](subscription-runtime-repair-2026-10-30.md).
For the subsequent activated daily-use flow and its preservation result,
see [Daily ACC use](daily-acc-use-2026-10-31.md).

## Daily-use mode — activated October 31

The separately approved version-2 subscription policy with `experience:daily`
authorizes the configured existing workspace as "My ACC" and makes a foreground
Send action prepare and transmit the exact hash-bound request without another
checkbox. The original version-1 review flow remains unchanged. This is an explicit
change to interaction consent, not a silent extension of the spent trial allowance.
The optional exact-input preview and source controls remain under Connections and
context. Source grants, request limits, expiry, revocation and billing restrictions
still apply. No request is sent on opening, status refresh or ambiguous recovery.

The original implementation notes below predate activation. Synthetic results establish code behavior, not
installed-client compatibility, account eligibility, successful live inference,
current server delivery, or business outcomes. No production configuration,
receipt, database, credential, source authorization or running process was changed.

## Behavior and integration boundary

`src/subscription_ai.py:SubscriptionAI` adapts the existing `NativeAI` service.
The same selected native owner, saved original user turn, bounded conversation
context, typed TODAY envelope, prepared ticket, request hash, review epoch,
revocation, response-attempt identity, parser and native response transaction apply.
No new business database, schema or parallel context store is introduced.

The guarded `tools/private_acc.py serve-owners` launcher accepts a separately
approved subscription policy. Subscription and API-key policies are mutually
exclusive. LEARN and POSTS retain their existing independent controls. This does
not enable every workstream's AI adapter or change BUILD/PEOPLE permissions.

`src/codex_plan_runtime.py:CodexPlanRuntime` uses the official local Codex
app-server's managed ChatGPT sign-in. It does not copy desktop credentials, export
tokens, inspect cached auth files, read journals, or call the separately billed API
adapter. Codex manages its own authentication inside a NEW, separately approved
private runtime home. Its auxiliary auth/runtime files are not ACC business memory.
ACC never reuses the desktop user's Codex home, projects, existing threads or hooks.

Constructors, startup, GET status and page opening neither launch Codex nor collect
source context. Explicit POST actions connect, start sign-in, refresh metadata or
disconnect this ACC session. Sign-in and metadata actions never start model turns.
Closing the ACC session does not revoke the saved OpenAI login; account-side
revocation remains separate. An active account, approved model catalog entry and
unchanged account/session binding are required before sending. Catalog discovery
alone does not prove entitlement or a successful response.

The staged repair uses an exact named permission profile, `acc-reviewed-input`,
instead of the legacy sandbox-mode/sandbox-policy combination. The profile denies
filesystem-root and temporary-directory access, grants read access only to the
empty isolated workspace roots, and disables local command network access. It
has no parent profile and no platform-default read grant. The handshake opts into
the experimental named-profile protocol; the RPC allowlist is unchanged. Effective
configuration must match, without any legacy sandbox override or extra read roots.
Only null optional profile defaults are normalized away. The returned thread must
identify the selected profile, exact working directory and `never` approval policy
before a model turn starts. Unknown protocol support fails before ticket spending.

Each consented request gets a fresh ephemeral Codex thread using only ACC-supplied
context. No resume/list/read-history RPC is exposed. The working directory must
be an empty isolated directory. The runtime configuration is exact and digest-bound:
ChatGPT authentication only; selected workspace; shell, browser, apps, MCP, hooks,
plugins, shell snapshots and project instruction reads disabled; read-only sandbox;
the built-in OpenAI provider without overriding its reserved ID. ACC submits a
turn only once; the official client manages internal transport retries, which ACC
cannot disable through this supported built-in-provider configuration. The preview
and hashed policy terms disclose that boundary. Effective configuration and thread identity are checked
before a turn. Unexpected instruction files/client actions/tool results fail closed.
Unsupported installed versions fail without falling back to weaker settings.

The preview is explicitly **the exact ACC input to Codex**, including the approved
context, ACC instructions, research choice, output schema and connection/configuration
bindings. Codex adds model instructions and protocol messages. This mode cannot
display or claim the exact final provider HTTP body. Existing API-key mode retains
its exact HTTP preview. A new, unchecked consent explicitly names the subscription
boundary. The original API request is not repurposed: app-server owns the supported
model protocol and does not receive API-only `max_output_tokens`/system-message
HTTP fields. Local byte/event/time limits bound delivery; they are not a provider
output-token cap or a dollar billing guarantee.

Successful completion, a nonempty final assistant message and the existing strict
conversation parser are all required. Commentary is not parsed as the final answer.
Reply provenance identifies subscription billing and the Codex thread configuration
as the model identity source. Revocation/context/account changes reject late replies.
Interrupted replies preserve the saved user turn and never cause automatic replay.

## Usage and spending

An explicit refresh reads account, model catalog and official quota metadata. Send
revalidates that metadata before inference; a failed metadata operation never causes
another billing route. The policy binds the applicable quota `limitId`; an unrelated
bucket must not block this model. Fresh official windows show remaining percentage,
window duration and reset time. Warn at 80% consumed, warn more strongly at 90%,
and stop new requests at a known 100%. Reaching the limit during a successful reply
still allows that reply to be saved. A reached limit remains latched through
unavailable metadata until fresh applicable quota verifies availability.

Missing/invalid/reset/stale windows display unavailable/stale, not zero usage or
unlimited allowance. Cached quota expires after 120 seconds. Request-token counts
are not used to invent a plan balance, reset time or dollar charge. This adapter
does not currently collect token-count events; those values remain unavailable.
The authorization's remaining request attempts are separately labelled, not presented
as remaining subscription credits. The Manage usage link is always available.

There is no API-key fallback, credit purchase, recharge, earned-reset redemption,
billing-setting change, or add-credit email operation. The RPC allowlist excludes
those actions. The founder must confirm account-side paid/credit overflow is off
before activation and keep it off; the policy records that confirmation, not an
independent live attestation of remote billing settings. ACC cannot establish that
setting through this protocol or guarantee remote settings remain unchanged.

The installed October 30 protocol also supplies `accountId` and
`ordinaryUsageAllowed`. Fresh included-usage permission for the pinned workspace
is required before a turn. Missing permission or workspace mismatch fails closed;
backend denial blocks inference even when displayed percentages remain below 100.

## Online research and PEOPLE

Web research requires both an explicit policy permission and an unchecked per-request
selection. It is included in the hashed preview; only consented requests set
app-server web search to `live`. The prompt requires accessible source URLs,
authors/dates when available, and a distinction between actual posts, inferred
problems and suggestions. Search content is untrusted evidence. Web search still
depends on account/model/workspace policy and is not exhaustive access to X.

No X or SocialData API, account, paid data source, scraping bypass, outgoing message,
follow, like or DM is enabled. This provides optional research in the conversation;
it does not yet populate PEOPLE's structured discovery workflow. That workflow and
its provider-neutral evidence contracts remain intact for a later permitted source
adapter. It must not invent post contents or verified business results.

## Shared-context boundary

The existing reviewed Gita/Codex bridge and typed TODAY selection are reused;
historical reports remain reported implementation, separate from observed Git
metadata and founder-approved decisions. Expired source grants remain expired.
Selecting an envelope remains optional. No Git collection happens on startup.

Neither subscription sign-in nor app-server exposes Gita chat history. This change
does not install Codex lifecycle publishers, capture every native Gita message,
enable Notion, import historical BUILD, broaden owner access or establish one-minute
synchronization. Conversations conducted inside ACC continue to use ACC persistence.

## One later activation package — separate approval required

1. Review the exact installed Codex executable/version and its supported protocol,
   expected ChatGPT email/workspace/model and applicable quota bucket. Verify credit
   overflow/extra-usage billing is disabled. No API key is needed. Do not treat the
   existing API allowance or its expired approval as subscription permission.
2. Review a NEW versioned subscription JSON and its `terms()` digest. Required fields:
   `version:1`, new `allowance_id`, current `manifest_sha256`, one native `owners`
   entry (proposed `native-later`), existing reviewed `model`, explicit `max_attempts`
   and `max_request_bytes` (at most 40,000), timezone-aware `expires_at` (within 30
   days of review), separate JSON `ledger`, absolute `.exe` and `executable_sha256`,
   new `runtime_home`, `runtime_config_sha256`, `workspace`, `expected_email`,
   `quota_limit_id`, `credit_overflow_disabled_confirmed:true`, and explicit
   `allow_web_search`. No API key field, automatic renewal or automatic reset.
3. Create the private runtime directory and empty `workspace` only after approval;
   install the exact `CONFIG_TEXT` exported by `src/codex_plan_runtime.py` and derive
   its SHA-256 mechanically. Protect these auth-bearing paths using the approved
   existing private access boundary. No existing Codex settings may be overwritten.
4. Confirm required owner/data/backup preservation and create versioned matching
   receipt copies for changed code dependencies. No ACC schema migration is needed.
   Create the existing-format metadata-only ticket ledger once, explicitly, using
   `--initialize-subscription-ledger`. Never overwrite a ledger or prior receipts.
   Replace expired evidence grants only if the founder separately approves their
   exact sources, scopes, revision, freshness and expiry. No old grant is extended.
5. Review one launch replacing the API flags with `--subscription-policy <new-json>`
   and `--approve-subscription <terms-digest>`. Perform one separately authorized
   guarded restart with preservation/delivery checks. No provider request is part
   of restart verification. No unapproved source or process probe is implied.
6. The founder opens TODAY, selects Continue with ChatGPT, signs in privately,
   refreshes connection/usage, optionally selects current approved evidence and
   web research, reviews the actual input boundary, and consents to their own first
   genuine conversation. Do not send a test message on the founder's behalf.

## Verification and sources

Focused synthetic tests: `tests/test_subscription_ai.py` and
`tests/test_subscription_ui.js`; directly affected legacy native request/preview
checks are also exercised. Temporary databases, fake subprocess streams and mocked
app-server replies only. No live sign-in, quota query, provider request or service
restart establishes activation in this implementation turn.

Official contracts consulted October 30, 2026:

- https://learn.chatgpt.com/docs/app-server — managed authentication, stdio protocol,
  ephemeral threads, completion events and quota reporting.
- https://learn.chatgpt.com/docs/config-file/config-reference — forced authentication,
  workspace selection, tool controls and provider retry settings.
- https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations —
  direct subscription request restrictions and tool availability. New direct-OAuth
  integrations may use that flow; this implementation selects managed app-server
  authentication, not an improvised OAuth implementation or undocumented token access.
- https://learn.chatgpt.com/docs/sign-in-with-chatgpt — shared subscription allowance,
  usage management, credit overflow and absence of conversation-history access.

This is a personal local integration. Distribution as a paid or remotely hosted
service requires a separate supported commercial integration review.
