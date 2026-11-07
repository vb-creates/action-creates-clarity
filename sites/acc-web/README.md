# ACC Sites web layer

This is the real ACC browser interface exported from `src/static`, plus a small
Sites Worker gateway. Python and SQLite stay in ACC; they are not reimplemented
in JavaScript or copied into Sites storage. No D1/R2 or paid provider is enabled.

From the ACC root, regenerate the code-only asset snapshot:

```
python -m tools.prepare_sites_assets
node sites/acc-web/scripts/export-policy.mjs
node --test sites/acc-web/scripts/test-gateway.mjs
```

From this directory, build with `node scripts/build.mjs`, then validate with
`node scripts/validate-artifact.mjs`. No npm install or shell build is needed.
`assets.json` is generated code, with source hashes in `asset-provenance.json`.
Only the hosted startup notice and private-preview label differ from local ACC.
The Worker embeds these text assets in `dist/server/index.js`.

New deployments have no backend by default and cannot save or read records.
`/api/hosting-status` distinguishes configuration from confirmed connectivity.
Do not interpret `backend_configured` as a successful backend health check.

Future server-only configuration uses native Sites environment tools:

| Name | Purpose |
| --- | --- |
| `ACC_BACKEND_ORIGIN` | Fixed HTTPS origin of a separately hosted ACC Python service |
| `ACC_BACKEND_TOKEN` | At least 32 characters, shared only with the Python service |
| `ACC_OWNER_ID` | Pinned Sites-authenticated user ID, not email or local storage-owner ID |

The Python side additionally pins `ACC_SITE_ORIGIN` to this Site's exact HTTPS
origin. Nothing is placed in browser JavaScript, asset snapshots or the hosting
manifest. Keep the Site owner-private. Request identity is trusted only behind
Sites dispatch, never on an independently exposed Worker URL.

The gateway and `tools/sites_backend_boundary.py` use `route-policy.json` from
the gateway's explicit route list. Both deny operations outside that list.
Review endpoints still use ACC's existing digest/revision/owner checks. Static
source access does not grant record access. Writes require same-origin JSON,
are bounded to 600 KB, and are never automatically retried. Inspect records
after an uncertain write. Browser cookies and authorization are not forwarded.

Synthetic full-stack preview: `python -m tools.preview_sites_acc` from ACC root.
It generates temporary four-owner fixtures, blocks provider traffic, injects a
synthetic identity in its loopback-only development adapter, and runs the real
gateway against the real Python routes. This identity injection is not part of
the built Worker. Never use this development adapter as a hosted server.

Existing-owner service entrypoint: `python -m tools.serve_sites_backend --help`.
It requires an exact approved manifest and existing receipts; never initializes
or migrates data. Do not use production manifests for hosting tests. Providers
and connected ingestion remain disabled. The service binds loopback; deploying
it requires a separately provisioned host and HTTPS ingress, not a laptop tunnel.

Ordinary original-owner file locks retain their Windows implementation. The
prepared hosted-only adapter in `tools/hosted_owners.py` uses approved read-only
memory snapshots with the original receipt validator and SQL authorizer; writable
owners retain the original file-backed adapter. See `deploy/acc-backend/README.md`
for the new empty-volume recipe and required Linux/container release checks.
`/api/hosting-identity` and `/api/hosting-health` are prepared locally and are not
part of the currently deployed version. Do not claim they are live before normal
private Sites publication.
Existing local Codex/MCP registrations and TODAY source identities are unchanged;
they have not become hosted tools.
