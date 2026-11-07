# Reusable TODAY → X draft → POSTS → return — November 6, 2026

Implemented in the existing integrated worktree, offline only. NOT activated in
8023. No model/X requests, actual credential reads, real database writes, migrations,
allowance installation, process changes, deployments or merges. Port8012 untouched.

## What now works in code

- A separate opt-in daily-marketing controller reuses ResearchConversationAI,
  NativeAI tickets, the corrected one-connection Responses transport, safe failure
  receipts and existing native conversation persistence. Questions are genuine
  user input, not a hard-pinned evaluation question. Preparation saves the user's
  words once. Each Send requires a fresh exact-byte/hash preview and explicit
  in-app consent. Opening/refreshing/reopening never sends automatically.
- Context contains bounded actual current-thread history (last eight turns, older
  turns explicitly omitted), confirmed onboarding goals/objective, recorded notes,
  completion/correction history, unconfirmed activities labeled as such, currently
  permitted relevant source excerpts, and up to three saved X drafts from the same
  conversation. Current user text is not silently clipped. Over-limit requests stop.
- Only explicitly imported sources are used for writing guidance in daily mode.
  The existing 81/102 catalog stays intact; no pending method cards are activated.
  Revision requests may retrieve against the immediately preceding user task too.
  Offline/synthetic historical replies are labeled as non-evidence. No assumed X,
  live Notion, writing samples, APAG, customers, emotions or published results.
- Source revocation/expiry/revision changes invalidate prepared request consent.
  Source-dependent assistant history and saved drafts are excluded from future
  transmissions when no longer permitted. Minimal transitive dependencies follow
  later replies, preventing revoked excerpts from returning through a follow-up.
  Local original records remain intact.
- A genuine saved assistant reply offers an inline **Save an X draft in POSTS**
  review in the existing conversation. Choose an exact user-authored message,
  review/edit the short post text, and explicitly authorize that local handoff.
  There is no new provider call, broad reusable writing grant or automatic save.
- Handoffs use existing conversation_writing_batches/drafts/items/selections.
  The transaction preserves exact user words, model-turn/request hashes, selected
  source envelope, consent and generation origin. Stable save IDs acknowledge lost
  responses without duplicates and reject changed payloads under the same ID.
- The saved draft opens in the existing POSTS editor and Drafts & History. Existing
  save/reopen/duplicate/copy and optimistic revision checking remain in use. An AI
  revision can be reviewed and saved as a separate draft; existing originals remain.
- The POSTS editor has an explicit approval for the exact saved revision. This is
  an append-only receipt in existing owner context storage; no new schema. Later
  edits invalidate that approval for the newer revision. Approval retries are
  idempotent. Suggested advice, saved draft, approved draft and publication are
  separate. This slice neither publishes nor records publication evidence.

## Safeguards and disabled activation boundary

No daily session review or allowance was installed. Absence of both new CLI options
leaves the current runtime behavior unchanged. Daily mode refuses to mix with a
frozen evaluation or synthetic mode. The loader never creates/resets a ledger.

`DailyPolicy` requires a separately reviewed enabled configuration and its exact
digest, selected founder-test identity/database/receipt, ownership manifest,
current code pins, dedicated ACC-Founder-Evaluation key metadata/privacy, finite
session limits and explicit expiry within 24 hours. Existing EvaluationEgress
continues to allow only one consented TLS connection to api.openai.com:443 and the
fixed /v1/responses endpoint, with lazy fenced credential use. No broader network
exception, tools, external actions, redirects, retries or automatic renewal.

Candidate FIRST daily session for separate approval (not installed):

- gpt-6.1-sol, standard/default processing, store:false, low reasoning;
- at most four explicitly consented sends, each <=32,000 bytes and <=1,200 output
  tokens including reasoning, no retries; existing ceiling remains four;
- proposed estimated session allowance US$0.80, explicit founder-approved expiry
  within 24 hours of installation, no recurring allowance;
- existing conservative reservation is $0.192480 per attempt, $0.769920 for four;
  maximum ordinary input/output estimate under the existing byte-plus-framing
  bound is $0.084192 per attempt. These are estimates, NOT guaranteed billing caps.

Official pricing checked November6: standard input $2/M, output $10/M, cached
input $0.10/M, 30m/12h cache writes $2.50/$5 perM:
https://developers.openai.com/api/docs/pricing . Pricing must still be current at
activation. Provider retention is not eliminated by store:false. Local history is
provided explicitly, following https://developers.openai.com/api/docs/guides/conversation-state .

Future launch DELTA only, after approval and preservation/identity checks:

    --resume <EXISTING_PROTECTED_PREVIEW_FOLDER>
    --daily-marketing-review <NEW_DAILY_SESSION_REVIEW_JSON>
    --approve-daily-marketing <EXACT_ENABLED_REVIEW_DIGEST>

Keep the existing isolated Python executable/worktree/bootstrap and 127.0.0.1:8023
binding. Do not add --research-real-review, fixture flags or reuse either evaluation
ledger. A separately approved operator must prepare/review the fresh code-bound
session configuration, install only its new finite ledger, and perform one guarded
8023-only restart. No request is sent by installation/startup/health checks.

## Focused evidence

`python -B -m unittest tests.test_daily_marketing -v`: **9 passed**.

Tests use new disposable synthetic owner stores and fake DNS/TLS/socket/provider
responses. They exercise the actual HTTP prepare/Send routes and corrected HTTP
transport, exact consent, model reply persistence, two different questions, current
source text/provenance, draft handoff, existing POSTS GET/PATCH storage, approval,
approval invalidation, reopen with a new controller, duplicate prevention, changed
draft/context, wrong owner/origin, source expiry/revocation including transitive
history, failed HTTP outcome, disabled/expired bindings and exhausted session stop.
The served modified native JS also passes Node syntax checking. No socket reaches
a provider; synthetic key-reader mocks never open a credential file.

`node --test tests/test_daily_marketing.js`: **4 passed**.

Browser-control fixtures verify explicit handoff/approval consent, source identity,
stable save IDs, retained browser draft, owner/synthetic-reply refusal, existing
editor reuse, unsaved edit protection, accurate provenance and arbitrary-question
decoration without pending research selection. These are logic fixtures, not a
live browser/model-quality acceptance test. No broad accepted suites repeated.

Preservation metadata: r2 request remains 14,575 bytes with SHA256
482486052c3389bc5bca7c9ca7811856bf697c8989e318a66ad1411fbbf58a9b.
Its allowance matches the installed checksum exactly; zero tickets, not revoked.
Source-writing r1 remains 10,317 bytes with SHA256
6079d88e2874f5b6b0ec58e2696ff87c6fc5e13fe57d2b2ca087d3a5d698cf4e;
no source-writing allowance exists. Neither evaluation artifact was rewritten or
repurposed. Earlier archived code pins are not approval for this changed runtime.

## Changed files

- tools/founder_onboarding/daily_marketing.py (new)
- tools/founder_onboarding/marketing_posts.py (new)
- tools/founder_onboarding/static/marketing-posts.js (new)
- tools/founder_onboarding/runtime.py
- tools/founder_onboarding/conversation_ai.py
- tools/founder_onboarding/evaluation_ui.py
- tools/founder_onboarding/static/conversation-request.js
- tests/test_daily_marketing.py (new)
- tests/test_daily_marketing.js (new)
- docs/daily-marketing-workflow-2026-11-06.md (new)

## Sources and remaining verification

Read the active Marketing Roadmap, accessible Engineering Standard, applicable
local rules, source-intake/retrieval/evaluation evidence and actual routes/storage/
consent code. The full ACC engineering playbook remains unavailable locally.
The latest founder instruction supersedes the roadmap's older r2-only next step.
Agent Notion access has not become a live ACC Notion permission.

Still unverified: real OpenAI account/model access and response quality, the complete
new flow in the founder's browser, and guarded activation against fresh process/
preservation metadata. No live sources were reimported. Source permissions must
still be valid when each new request is prepared/sent; expired snapshots need the
founder's explicit source-review action, never silent renewal.

Founder exercise AFTER separate activation: type a real observation and ask for
one authentic X post; inspect the exact request and consent to Send; ask for one
revision and consent again; review the chosen draft/source and Save in POSTS;
edit/save/approve its exact revision; reload, return to TODAY and ask to continue
from that saved draft. Check that ACC treats it as a draft, never as published.
