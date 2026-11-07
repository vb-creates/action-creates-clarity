# Isolated preview restoration — November 7, 2026

RESTORATION: PASS. Exactly one startup of the previously stopped8023 preview;
no process was stopped or restarted. PID21188, creation134384901387659627,
image C:\Python314\python.exe. Final health HTTP200, real_model_enabled:false,
conversation_fixture:false, oauth_configured:false, live_databases_used:false.

## Minimum startup change

The old daily-review loader required an active spending/pricing authorization
before constructing the local UI. That authorization expired November6 at23:59IST.
The expiry was not changed.

- tools/founder_onboarding/daily_marketing.py now separates startup binding
  verification from paid-operation authorization. A separate, exact-digest,
  code-pinned disabled-startup review is required for the exception. The original
  daily policy, review digest and ledger terms remain unchanged. Paid active(),
  preparation and sending still refuse; credential/transport/network callbacks
  are additionally replaced with explicit refusal functions in this mode.
- tools/founder_onboarding/runtime.py accepts the paired disabled-startup review
  and approval arguments, installs no OpenAI egress, and marks the controller
  unarmed. Existing native POSTS handoff presentation remains available and the
  preview label states that paid AI is disabled. Notion still requires its own
  reviewed deployment and explicit founder source permission/OAuth.

No shared src/ production code or8012 configuration changed.

## Versioned startup records

Under the existing protected directory
.tmp/founder-onboarding-dcd0ae1b34484cf29ccd62f0df317727:

- paid-ai-disabled-20261107-r1.review.json, digest
  f4262aa66d39f7a29a716cdf35c7264ccafff54cb2594c67fd8c9a39c8d7868b
- notion-intelligence-20261107-ui-r1.review.json, digest
  8d9fb3ddf6406a2caf28f403a90b91c38df016239d8ea30a7c45645e904171b4

The new Notion review changes only the two runtime/startup-code pins. Pages,
purpose, owner, manifest, storage and November13 expiry remain unchanged. No
original review, allowance, receipt, source permission or baseline was rewritten.
The daily allowance still has one spent ticket, three historical remaining sends,
$0.80 estimated ceiling and original expiry; zero usable paid sends now.

## Verification

Seven new tests in tests/test_disabled_preview_startup.py passed: expired paid
startup refusal, original policy-term preservation, missing/wrong approval,
changed code, changed original review, wrong owner, and controller/credential/
transport refusal before ledger work. No accepted broad suite repeated.

The standalone .test-tmp/restore-preview-20261107.py used the existing Windows
identity, write-denying database pins, immutable inspection and clean-sidecar
guards. Pre/post snapshots matched the original verified four database files,
identities, backups, owner controls, receipts and permissions. Saved schema/count
checkpoints matched, including founder-test's one conversation and13turns. Exact
database hashes preserve the existing saved response, sources and draft state.
All81sources/102research-pending cards remained unchanged. The original daily
allowance bytes and all prior frozen evaluations remained identical.

TODAY HTML, source-panel Notion loader, Notion controls and native POSTS handoff
rendered through the actual handler offline using immutable owner reads. No live
browser session was claimed. The actual running server returned health HTTP200;
that GET occurred before the final protected-state comparison, with no later
HTTP requests or writable SQLite inspection connections.

Phase evidence uses restore-preview-20261107-r1: .prepared.json,
.startup-attempt.json, .launch.json, .post.json, .stdout.log and .stderr.log.
The startup operator permits only that one child launch, denies credential
content access and permits only literal-loopback health traffic during postcheck.

No API request, credential-content read, Notion OAuth/synchronization, source
import, allowance renewal, database migration or owner write occurred. The empty
Notion cache and absent vault remained unchanged. Port8012 was untouched.

## Founder browser

Open http://127.0.0.1:8023/workspace#today. If the private session must be renewed,
visit http://127.0.0.1:8023/onboarding once in the same founder browser, then return
to TODAY. Existing saved onboarding data remains intact. Sources you permit ACC
to use exposes the disconnected Live Notion intelligence interface. No connection
was initiated. Browser interaction remains the founder's acceptance test.
