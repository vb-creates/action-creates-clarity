# ACC Sites integration — 2 November 2026

Follow-up: the founder subsequently signed in successfully, confirmed by the
provided screenshot and authenticated Worker responses. The portable backend,
persistent storage recipe and updated sign-in diagnosis are now prepared in
[the backend follow-up](acc-hosted-backend.md). This document records the first
deployment increment; its earlier sign-in and portability blockers are historical.

The smallest architecture that preserves ACC is:

```
Browser → private Sites authentication → ACC Worker (existing UI + bounded API gateway)
                                       → HTTPS → existing Python owner handler → SQLite owners
```

The first two components are deployed. The Python hop is implemented and tested
locally with synthetic stores, but no hosted Python service has been provisioned.
Sites Workers cannot run this existing standard-library Python process or mount
the laptop databases. The product logic has not been rewritten in JavaScript.

## Private deployment

- URL: https://acc-private-web-20261102.yummyode.chatgpt.site
- Site: `appgprj_6ae80c4f6640819191f99fe0f82ede4a`
- Saved version: `appgprj_6ae80c4f6640819191f99fe0f82ede4a~appgver_04a16b7f99fc8191acc01281002c808e`
- Deployment: `appgdep_6ae80dd713c88191ab127e706e31c592`, reported `succeeded`.
- Source commit: `4553cb9aa5a82bfb8936f5b38737b10a0562a1c4` in the isolated Sites source repository.
- Audience verified as custom with the owner as its only allowed user, no groups,
  editors or external visitors. No audience changes were made.
- Runtime environment revision: `0`; no backend URL, token or owner pin configured.
- No Site MCP server, D1, R2, scheduled job or paid provider was enabled.

Every Sites deployment is technically a production deployment. This one is an
owner-private web preview containing application code only. No public launch was
performed. The deployment archive contains only the hosting manifest and one
Worker ESM file with embedded original browser assets.

## Implemented

- `sites/acc-web/worker/gateway.mjs`: Worker routing, Sites user identity, explicit
  owner pin, fixed server-only HTTPS upstream and credential, JSON limits,
  same-origin writes, no-store responses and header filtering. No automatic
  mutation retry or redirect following. Uncertain writes are labelled uncertain.
- `tools/prepare_sites_assets.py`: allowlisted export of the existing browser
  source. Original asset hashes are retained in `asset-provenance.json`. The
  exported startup error and private-preview label are adjusted for hosted use;
  local browser code and its receipt hashes are retained.
- `tools/sites_backend_boundary.py`: opt-in wrapper around the original owner
  handler. Requires the service credential, exact Sites origin and pinned user
  before any operation. Retains storage-owner/manifest headers and original
  permission, provenance, digest, append-only and revision checks.
- `tools/serve_sites_backend.py`: migration-free service entrypoint for separately
  approved existing owner manifests/receipts. No default database. Validates the
  service configuration before opening owners. Reuses the four-owner offline
  runtime, disables all providers/ingestion, binds loopback and supports an
  existing exact bridge policy. It does not provision TLS or change receipts.
- `tools/preview_sites_acc.py`: actual gateway + Python owner routes using freshly
  generated four-owner fixtures. No real-data path option. The development
  adapter injects a synthetic identity only on loopback and is excluded from
  the deployed Worker. Fixture creation and temporary receipts are explicitly
  synthetic; no real permission or schema was changed.
- Cross-language tests exercise the Worker transport into the actual Python
  handler, not a replacement API or a collection of mocked ACC responses.

No existing Python application module, local runtime registration, owner
manifest, receipt, production database, source identity or approval was changed.
The root ACC Git index/history was not committed or pushed. The Sites helper
committed and pushed a sanitized source-only checkout under ignored `.tmp/`.

## Capability boundary

| Capability | Owner-private deployed Site now | Synthetic full-stack verification | Existing local ACC |
| --- | --- | --- | --- |
| Existing interface and navigation shell | Served through Sites | Browser checked | Retained |
| ChatGPT sign-in and private access gate | Platform access enforced | Owner/anonymous rejection tests | Local boundary retained |
| TODAY native thread creation, saved messages, reopen | Backend unavailable: 503 | Actual existing routes and persistence passed | Retained |
| Owner catalog, selection and isolation | Backend unavailable: 503 | Actual four-owner routes passed | Retained |
| Saved history and legacy memory reads | Backend unavailable: 503 | Original route reads passed | Retained |
| Native recall inside an AI request | Unavailable | Not claimed by these tests | Existing separate AI/recall controls retained |
| TODAY business-action approval | Backend unavailable: 503 | Original source/digest/revision checks passed, no execution authorized | Retained |
| Reviewed business decisions | Backend unavailable: 503 | Original accept, read-back, wrong-owner and stale-review checks passed | Retained |
| Saved writing edits | Backend unavailable: 503 | Original draft save, provenance and revision checks passed | Retained |
| Reading activities and source permissions | Route adapter prepared; backend unavailable | Not separately exercised in this task | Retained |
| AI replies, paid generation, subscription runtime | Explicitly blocked at gateway | External provider traffic blocked | Existing separate allowances unchanged |
| BUILD execution, development handoffs, Codex ingestion, connection changes | Explicitly blocked | Gateway denial checks passed | Existing controlled local paths unchanged |
| Export, contextual LEARN, research and networking refresh | Not enabled by hosted route policy | Not claimed | Existing local behavior unchanged |
| Existing ACC MCP tools | Not hosted by this Site | No proposal-tool call made in this task | Existing registration unchanged |

The deployed preview does **not** contain synthetic or founder records. It must
display backend-unavailable rather than fabricate empty lists, accepted records
or successful saves. Configured backend status is not a connectivity check.
No claim is made that production data or current local receipts were inspected.

## Verification

- Seven Worker boundary tests passed: identity/owner authorization, explicit route
  exclusions, same-origin JSON, streaming size limit, header isolation, redirect
  and uncertain-write behavior, and rejected loopback/tunnel configuration.
- Seven Python integration tests passed through Node's Worker request handler
  into actual Python HTTP routes. These cover native persistence, owner isolation,
  catalog/history/memory/capability reads, saved writing with unchanged source
  quote, decision acceptance/read-back/revision conflict, TODAY approval source
  identity, and direct-backend access denial.
- All new Python modules parsed; Worker artifact validated as ESM exporting
  `default.fetch`. The deployment artifact was inspected for its exact file set.
- Browser checked existing TODAY, explicit owner selection and Where we are using
  disposable synthetic data. Screenshot: `acc-sites-synthetic-review.png`.
- Sites reported private deployment success; the public unauthenticated request
  reached its ChatGPT sign-in gate.
- Selecting the existing owner account in that sign-in flow returned an OpenAI
  `400 Invalid content type: text/html; charset=UTF-8` error before returning to
  ACC. The authenticated hosted screen is therefore **not browser-verified**.
  No credential/permission changes or connection repairs were attempted. This
  platform sign-in failure is separate from the missing Python backend.

Commands from the ACC root:

```
python -m tools.prepare_sites_assets
node --test sites/acc-web/scripts/test-gateway.mjs
python -m unittest discover -s tests -p test_sites_integration.py -v
python -m tools.preview_sites_acc
```

The focused integration checks require permission for loopback sockets; they
cannot pass inside this machine's default network sandbox. No previously
accepted broad regression suite was repeated. The standalone web build uses
Node 22+ with no dependency installation; Python remains standard-library only.

## Precise remaining launch blockers

1. **Host the Python service with durable storage and HTTPS.** No such endpoint
   or hosting account was selected/provisioned here. Sites alone does not supply
   the current Python/SQLite process. The service entrypoint deliberately stays
   loopback; a separately provisioned host needs TLS ingress, process supervision,
   backups and a restore check. Do not expose the laptop or use a tunnel.
2. **Preserve the owner-lock contract on the selected host.** Original-owner
   immutable reads currently require a Windows file lock. The existing guard
   rejects Linux instead of silently weakening that guarantee. Use an approved
   Windows service host or implement/review an equivalent Linux storage contract.
3. **Approve hosted storage placement separately.** Current receipts bind local
   paths, file identities, backups, schema and code. They cannot simply be copied
   to another machine. For founder records online, separately approve storage
   placement and host-specific receipts; no transfer/migration happened here.
4. **Configure and test the service binding.** Set `ACC_BACKEND_ORIGIN`,
   `ACC_BACKEND_TOKEN`, `ACC_OWNER_ID` in native Sites runtime configuration and
   the matching token/user plus `ACC_SITE_ORIGIN` on Python. Pin the actual
   Sites-scoped user ID; do not substitute email, account ID or storage-owner ID.
   Verify signed-in access and unauthorized rejection end-to-end over real TLS.
5. **Decide the public product's identity/data model.** This integration remains
   one founder workspace. Serving multiple customers needs server-enforced tenant
   ownership and separate data scopes; merely changing Sites to public would not
   create a multi-user product. The pinned-owner gateway fails closed for others.
6. **Port each local service capability deliberately.** Codex app-server sessions,
   local project access, MCP bindings and provider allowances remain local. Each
   hosted integration needs its own source/permission/consent design; this task
   granted none. Public access and any paid infrastructure/provider activation
   still require the user's separate explicit approval.
7. **Complete hosted sign-in verification.** Resolve the observed platform
   account-selection error and verify the owner can reach the deployed interface.
   Sites deployment success and a visible sign-in gate do not prove that step.
