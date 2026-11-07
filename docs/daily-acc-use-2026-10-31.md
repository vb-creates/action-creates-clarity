# Daily ACC use — activated October 31, 2026

The founder approved the combined activation proposal. It was installed with
exactly one guarded restart, replacing verified PID 32268 with PID 19184
(creation FILETIME `134378871231131271`) at `127.0.0.1:8012`.
No live AI request was submitted. The first completed daily-mode reply is still
unverified and must be initiated by the founder.

The production result is retained in
`C:/Users/Vaibhav/Documents/ACC-Private/access/daily-use-20261031-r1/activation-result.json`.
All four database main-file byte hashes, schemas, scopes, backups and existing
file ACLs matched the fresh preflight baseline afterward. Existing owner
capabilities matched. Prior receipts, the spent trial ledger and the isolated
sign-in home were preserved. Only the approved runtime configuration was replaced,
with its original bytes retained in `runtime-config-before.toml`; its file ACL
remained identical. The new daily ledger contained no tickets after verification.
No old source grant was renewed, no Git capture was repeated, and no credential
or journal was inspected. The live listener/process identity was verified afresh,
without assuming its historical PID. No CIM or elevated administrator access was
used. The new metadata/receipt/manifest/ledger bindings passed guarded launcher
validation before the single stop/start.

The app was opened and visually checked: My ACC is selected, Workspaces and
Connections and context are collapsed, and the existing failed user question has
one foreground Try the reply again action. Merely opening it did not create or
submit a conversation. Today's older overview sentence still incorrectly says AI
replies are disabled because it describes the global offline provider setting;
the native daily subscription path is separately enabled. That nonblocking label
needs a later source/receipt update; it was not silently patched after activation.

## The daily experience

Open My ACC, start or continue a Brain Dump, type or use the microphone, then
press Send. Send connects/refreshes the subscription metadata as needed, saves and
prepares the words through the existing native ticket flow, and submits that exact
hash-bound request. No second consent checkbox is required in daily-use mode.
There is no idle polling. Browser microphone access starts only on the microphone
button; recognized words go into the recoverable text draft. Audio is not stored
by ACC. The existing browser speech-service privacy disclosure remains visible.

The reviewed configuration names the existing `native-later` owner as My ACC.
Workspaces remain separate; other stores remain available inside a collapsed
Workspaces control. An explicitly remembered other workspace is preserved. No
server route selects an owner implicitly: requests still carry the exact owner
and manifest headers, and delayed responses cannot cross owners.

Connections, detailed usage, source disclosures, revocation and the optional exact
input preview are under Connections and context. Approaching-limit warnings stay
visible outside that section. Expired or unavailable subscription access keeps the
draft and reports the problem instead of silently substituting an offline reply.
The unconfigured offline workflow remains available. A restored prepared message
has a Send saved message button beside the conversation and is never auto-sent.
Ambiguous preparation/delivery never causes automatic resubmission.

Version 1 retains its existing explicit-preview interaction. Version 2 requires
`experience:daily` and different hashed approval terms; it is not enabled merely
by updating JavaScript. Daily Send is the explicit transmission action, while
owner isolation, source consent, correction/revocation fences, request hashing,
original-word persistence and the existing reply transaction still apply.

## Verification and files

40 focused browser regressions passed, including the existing native recovery and
owner isolation checks and the new one-Send, stale-connection, expired-permission,
prepared-request recovery, failure and microphone checks. Six focused Python
regressions passed for daily policy approval/revocation, unchanged exact-input
guards, cached status, expiry, public workspace presentation and API-mode consent.
Only temporary synthetic databases and fake inference were used. The new catalog
route was exercised without a real HTTP listener. An initial synthetic fixture
needed its temporary allowance ledger initialized; the final run passed.

Changed for daily use: `src/subscription_ai.py`, `src/owner_routes.py`,
`src/static/storage-owners.js`, `src/static/native-brain-dump.js`,
`src/static/brain-dump.js`, and their tests in `tests/test_subscription_ai.py`,
`tests/test_subscription_ui.js` and `tests/test_storage_owners.js`.
The previously staged runtime repair remains part of the same activation package.

## Exact approved activation package

Workspace review folder:
`.test-tmp/acc-daily-ux-20261031/activation-review`.
Its `activation-plan.json` contains the exact proposed command, configuration,
hashes and preservation conditions. It includes four receipt copies, a manifest,
subscription policy, unchanged-scope bridge rebinding and the new runtime config.
Only existing non-secret authorization/receipt documents and source-code pins were
read to derive it. No database, journal, credential or process was inspected.

- Proposed private control directory:
  `C:/Users/Vaibhav/Documents/ACC-Private/access/daily-use-20261031-r1`.
- Manifest SHA-256:
  `bac7d2a16a04ebca0420b7cc3f2f624173781095c2d1425cc224337a172cf7ed`.
- Subscription approval terms SHA-256:
  `120c6b119f1425f054867c843471679af5ec1c38539d6512050d4d4cce420365`.
- Code-map SHA-256:
  `f0d880c1a5de3bd813b452421e3cfe33aac0f172a1164c6d1211e34ac4a5f669`.
- Existing owner/account/workspace/model, request-size ceiling and no-API-fallback
  restrictions are preserved. Selected owner remains `native-later`; model remains
  `gpt-6.1-sol`. Only user Send/Try again actions can submit model requests.
- Proposed allowance: up to 10,000 foreground request attempts through **November
  29, 2026, 23:59:59 IST**, with earlier stopping at verified subscription limits or
  revocation. This technical ceiling is not 10,000 purchased credits, a balance or
  a promise that the subscription will support that many replies. There is no
  automatic renewal, purchase, API fallback or agent-submitted test request.
- Keep the existing isolated signed-in ACC runtime home. After approval, retain an
  exact old config copy before replacing only its `config.toml` with the reviewed
  named-profile config. No auth file is copied, inspected or changed by the agent;
  the official client continues to manage its own existing sign-in.
- Preserve the old spent ledger and every prior receipt. Install new versioned
  controls and a new allowance ledger; never reset or overwrite the trial ledger.
  Only seven reviewed code dependencies are repinned in the new receipt copies.
- The bridge's existing source expiry, revision and scopes are unchanged. No Gita
  history import, Git capture, live Codex publisher, Notion integration, historical
  BUILD access, LEARN provider or POSTS provider is activated by this package.

Activation requires fresh narrowly bounded service/source preservation checks
against the current state. Do not assume an old PID, or enforce database byte
hashes captured before legitimate later conversations. Abort on unexpected drift,
pending work, nonempty WAL or target-path conflicts; no checkpoint or retry.
One separately approved guarded restart at `127.0.0.1:8012` installs both the
runtime correction and daily-use mode together. Verify unchanged databases,
schemas/scopes/backups and successful delivery afterward, without an AI request.
The founder's next Send is the genuine test. The URL remains
`http://127.0.0.1:8012/#today`.

The founder separately approved the restart, isolated runtime config replacement
and new allowance installation. Those operations are now complete. The original
workspace proposal remains unchanged as historical review evidence; the production
activation result above records completion. No further restart or AI request is
authorized merely by this document.
