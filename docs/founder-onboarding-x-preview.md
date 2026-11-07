# Founder onboarding with X — isolated development preview

> **November 4 update:** The active preview on 8023 now supports the approved
> manual onboarding and saved growth journey. X authorization and API reads are
> deferred; the setup steps and spending flag below describe the earlier OAuth
> implementation, not the current manual runtime. See
> [the November 4 implementation and test report](founder-growth-journey-2026-11-04.md).
> The existing OAuth module and token files have been preserved without reading
> credentials. Do not follow the historical X setup to test the manual journey.

Implemented in `tools/founder_onboarding/`; no production `src/` changes. This is
part of the integrated ACC worktree and reuses its existing owner schema, native
conversation storage, TODAY routes, completion/correction ledger and frontend
components. It is not a new TODAY chatbot. No live activation/cutover is involved.

## Founder-only setup

Open http://127.0.0.1:8023/onboarding in your regular browser, using that exact
host. The first browser is bound to this test session; use that same browser for
X authorization and its callback. Do not open it first in an unrelated browser
or script that discards cookies.

1. In [X Developer Console](https://console.x.com), open an existing suitable
   development app or create a separate development app if permitted without
   buying anything. Do not modify an app already used by another service.
2. In user authentication settings, enable OAuth 2.0 and choose **Native App**
   (public client). Choose Read only wherever the console offers permissions.
   No client secret, API key or app-only bearer token is used by this runtime.
3. Register this callback EXACTLY, without a trailing slash:
   `http://127.0.0.1:8023/oauth/x/callback`.
   X explicitly documents the numeric loopback host for local development.
4. Supply your genuine website/app information if the Console requires it.
   This task does not create a public website or establish that X accepts any
   particular Website URL field value. If app creation/configuration is blocked
   by billing or account access, stop and report that screen; do not purchase
   credits, enable billing/auto-recharge, or invent an address.
5. Copy the **OAuth 2.0 Client ID** from Keys and Tokens and enter it only in the
   preview's local masked setup field. Do not send credentials in chat, logs or
   screenshots. Click Save app configuration, then Connect X and authorize your
   actual account on X's own screen. The runtime never asks for an X password.

Sources: [X app configuration](https://docs.x.com/fundamentals/developer-apps),
[PKCE flow](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code),
[public-client token exchange](https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token).

## Cost and permission boundary — no spending approved

The requested scopes are `tweet.read users.read`, the documented mapping for
authenticated user lookup. No tweet.write, follows.read/write, like, DM or
offline.access scope is requested. The token exchange is an authentication
operation, not a profile/history lookup. No OAuth token identifies the user to
ACC by itself: this is not OpenID Connect and no ID token is assumed.

The initial preview NEVER performs a resource read automatically or on callback.
The only implemented future resource-read plan is:

| Request | Limit | Published maximum estimate |
| --- | --- | --- |
| `GET https://api.x.com/2/users/me?user.fields=description` | One request, one user, no expansions, no retry | US$0.010 |

The official price is $0.010 per user read. The owned-read discount is not assumed
for `/users/me`; the documented discounted endpoint list concerns specific
user-ID resources. X credit balance and endpoint access are account-specific and
have NOT been inspected. X documents prepaid credits and blocked requests when
balance is insufficient; credits can go slightly negative. No credit purchase or
auto-recharge is authorized. OAuth configuration alone does not prove API access.

Sources checked during implementation:
[authentication mapping](https://docs.x.com/fundamentals/authentication/guides/v2-authentication-mapping),
[current pricing/credit rules](https://docs.x.com/x-api/getting-started/pricing).

Separate explicit founder approval of the stated endpoint, one-user maximum and
US$0.010 estimate is required BEFORE enabling this read. Default runtime omits
`--approve-one-profile-read-usd-0-010`; its API refuses the read even after OAuth.
The UI button is disabled. A future separately approved runtime can reserve one
attempt durably before transmitting; timeouts, malformed replies and server
errors consume that attempt, with no automatic retry. No following/timeline or
creator-lookup endpoints have been implemented or called. The transport rejects
all other X endpoints and all write actions.

## Functional screens and truthful limitations

1. **Connect X:** genuine authorize URL, S256 PKCE, cryptographic state, ten-minute
   pending-flow expiry, same-browser binding and single-use code exchange. User
   denial, incorrect/duplicate state and replay do not establish a connection.
   Actual founder authorization still requires the Console setup above.
2. **Name:** editable actual name supplied by you. X name is suggested only after
   the separately approved authenticated profile read succeeds. No fictional name.
3. **Direction:** product/service, audience/personal brand, online business or
   Something else, with your own words. No goal is inferred from OAuth.
4. **Interests:** editable selections and additions. No initial X suggestions;
   a future approved profile read can suggest tentative categories from explicit
   bio keywords, identified as such. Confirmed choices remain authoritative.
5. **Inspirations:** real handles entered by you with their X profile links.
   They are labelled user-supplied and unverified, never invented following
   relationships. No fabricated creator catalogue or API lookup runs.
6. **Bring context:** optional notes/links saved locally; their contents are not
   fetched. Upload area is explicitly a draft, with no file input/upload endpoint.
7. **Review and begin:** separates genuinely retrieved X profile evidence from
   your explicit answers. On confirmation, saves your exact chosen context once
   into an existing native Brain Dump conversation in the isolated owner. Opens
   the actual redesigned TODAY with browser speech/highlighting and the real
   composer, completion and correction routes. Model replies remain offline;
   this runtime does not connect to the founder's live subscription/allowance.

The separate ChatGPT onboarding prototype was not available in this task's
sources. Styling follows the approved warm ACC palette, spacious typography and
progressive stages; fidelity to an unseen prototype is not claimed. New real
founder OAuth, visual flow and device speech require founder acceptance.

## Isolation and data handling

- Fixed loopback port **8023**, never 8012. No automatic fallback to another port.
- Creates a NEW directory under `.tmp/founder-onboarding-<random>` with a protected
  Windows DACL for the current Windows user and SYSTEM; rejects an untrusted
  mutable parent. Does not change any existing ACL. First launch must be as the
  founder's normal Windows user, not a different sandbox account.
- Four new empty development databases with distinct storage identities and
  their own local receipts/empty recovery snapshots. Storage IDs are development
  identifiers, not fictional people or substitutes for your real X account.
  Nothing reads/copies the four real owner stores or their backups.
- Tokens, Client ID, API attempt reservation and onboarding answers are persisted
  only using current-user Windows DPAPI. PKCE verifier/state stay in server RAM;
  no offline refresh token is requested. Token lifetime is short; expired grants
  require explicit reauthorization. Tokens never enter browser storage/responses.
- HttpOnly SameSite=Lax cookie, same-origin CSRF token, exact Host/Origin checks,
  bounded JSON, no-store/no-referrer headers, self-only script/style policy,
  escaped text and disabled callback/request logging. Loopback HTTP is a local
  founder test, not production multi-user authentication. It does not defend
  against a compromised same-user process or an attacker winning the initial
  browser-session claim.
- Audit guard refuses unrelated SQLite files, credential/transcript files and
  subprocess/model runtimes. External socket traffic is denied except inside
  the exact TLS X token/profile transport; no proxy or redirects are followed.
- Existing live hooks, MCP, permissions, approvals, usage and service are not
  inspected or altered. Existing normal Codex hook delivery is independent of
  this preview and must not be mistaken for preview access to live stores.
- New preview data remains protected on disk after stopping. No automatic resume
  reads existing credential files, and no automatic deletion discards your real
  answers. Restart/resume of an existing test directory is not implemented.

## Focused verification and launch

`python -B -m unittest tests.test_founder_onboarding -v` uses disposable stores,
mocked X replies and in-memory HTTP sockets. Covers scopes/callback/PKCE, state,
browser/expiry/replay/denial, excess scopes, cost refusal, one-attempt accounting,
user correction precedence, secret-free status, origin/session/CSRF protection,
actual native handoff idempotency and TODAY objective continuity/owner separation.
Changed JS passed Node syntax checks. A separate synthetic Windows probe verified
private creation, DPAPI roundtrip, and refusal of unrelated DB/DNS/subprocess work.
No live OAuth, API read, private credential or paid model was used in tests.

Launch as the same normal Windows user, from the integrated worktree:

```powershell
python -B -m tools.founder_onboarding.runtime
```

The prepared founder instance is launched hidden with sanitized stdout/stderr.
Use `/health` for a content-free readiness check; do NOT open `/onboarding` in a
test client before the founder because the first browser claims this private
session. Do not stop/restart 8012 or run the separate cutover procedure.
