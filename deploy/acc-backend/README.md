# Prepared single-owner ACC backend

This directory is a deployment recipe, not an activated service. No provider,
VM, disk, DNS, certificate, firewall rule or hosted data has been provisioned.

Use one Linux VM with local durable SSD storage, one ACC Python process, and
Caddy HTTPS ingress. SQLite remains on the same host as its application; do not
put these files on NFS, ephemeral serverless storage or a shared multi-host disk.
Do not scale the backend horizontally. The process also holds a volume lock.

The concrete starter recommendation is DigitalOcean Basic Regular: 1 vCPU,
1 GiB RAM, 25 GiB SSD ($6/month), plus weekly provider backups (20%, $1.20/month),
about $7.20/month before taxes, domain charges or transfer overages. This is a
proposal for approval, not an activated purchase. Choose the region and actual
backend subdomain with the founder. Verify the final account quote before billing.
Source: https://www.digitalocean.com/pricing/droplets (checked 2 November 2026).

The 512 MiB backend container limit, four-request concurrency limit, and 16 MiB
maximum read-only snapshot are intended for the initial low-traffic empty
workspace. Test memory on the chosen Linux image before accepting real records.
Large retained history needs a separately reviewed capacity/storage decision.

## Storage and security contract

The ordinary Windows application and file-lock implementation are unchanged.
The optional hosted path reuses the original owner receipt validator and SQL
authorizers. Read-only history is a hash-approved in-process SQLite snapshot;
it does not trust SQLite's immutable-file flag on a mutable Linux source. It
rejects pending WAL/journals, changed bytes, source identity/sidecar changes and
oversized snapshots. Every connection is query-only and keeps the original
read-only SQL authorizer. The persisted source is never rewritten. The memory
copy alone receives SQLite's documented WAL-header conversion for deserialize.
Writable owners continue using their original file-backed owner adapter.

The source of truth remains the approved persistent owner files. A read snapshot
is a process cache, not a new persistent record store. Initialization creates
four **empty** owners using ACC's existing schema; it imports zero records and
cannot adopt, overwrite, repair or rebind existing storage. Initialization is
never part of ordinary server startup.

| Persistent host path | Runtime path | Access |
| --- | --- | --- |
| `/srv/acc/state/owners` | `/var/lib/acc/owners` | Native/writing owners, read-write |
| `/srv/acc/state/history` | `/var/lib/acc/history` | Read-only approved history source |
| `/srv/acc/state/metadata` | `/var/lib/acc/metadata` | Manifest, receipts and bundle, read-only |
| `/srv/acc/state/backups` | `/var/lib/acc/backups` | Original approved backups, read-only |
| `/srv/acc/state/recovery` | Maintenance container only | New consistent backup sets |
| `/srv/acc/tls` | Proxy `/data` | Persisted certificate state |
| `/srv/acc/secrets/backend-token` | Backend `/run/secrets/acc_backend_token` | Secret file, read-only |

The backend has no published host port and only an internal Docker network.
The proxy alone has external networking. The Python offline runtime still blocks
outbound provider and connection traffic. Kernel/container protection complements
the existing application checks; it does not replace them. Treat the VM/Docker
administrator as trusted. There is no Docker socket mount or privileged container.

Compose defaults proxy host bindings to `127.0.0.1`. Opening authenticated HTTPS
ingress to the internet requires separate approval. Sites remains owner-private.
Every record route requires the strong service token, exact Site origin and
Sites-scoped owner ID, plus ACC's existing storage-owner/manifest/review checks.
The proxy never creates an identity or inserts an authentication token.

## Preparation completed locally

From the ACC worktree:

```
python -m tools.prepare_hosted_bundle --output <new-empty-code-bundle-directory>
```

The exporter selects source code and explicit build configuration, retaining
raw source hashes in `SOURCE-MANIFEST.json`. It never copies a worktree, Git
metadata, runtime configuration, receipts, journals, databases or credentials.
Only this sanitized bundle should be transferred to the future host.

## Procedure after explicit deployment approval

1. Approve the provider/region, budget, existing backend subdomain, authenticated
   TCP 443 ingress and **empty** workspace deployment. No existing private records
   are included. Keep SSH restricted to the founder/operator's address, and never
   publish port 8010. Do not enable AI, paid providers or local Codex connectors.
2. Provision the VM and Docker Compose only after approval. Transfer the source
   bundle only. Resolve official Python 3.13 and Caddy image digests and record
   those immutable references in `runtime.env` using `.env.example` as the names
   template. Never put the backend token in that file. Docker tags in the template
   are preparation defaults, not a verified release pin.
3. Before release, run the new tests on Linux with Python 3.13+ and Node 22+:

   ```
   python3 -m unittest discover -s tests -p test_hosted_backend.py -v
   python3 -m unittest discover -s tests -p test_hosted_packaging.py -v
   node --test sites/acc-web/scripts/test-hosted-binding.mjs
   docker compose --env-file runtime.env -f compose.json config --quiet
   docker compose --env-file runtime.env -f compose.json build backend storage
   ```

   Validate Caddy's configuration with the approved Caddy image and chosen
   hostname, without starting the proxy or requesting a certificate:

   ```
   docker run --rm --network none --env ACC_BACKEND_HOST=<approved-hostname> --mount type=bind,src=<absolute-Caddyfile>,dst=/etc/caddy/Caddyfile,readonly <approved-caddy-image-digest> caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   ```

   Stop on any failed test or validation. This Windows environment had neither
   Docker nor an installed WSL distribution, so those Linux/container gates
   have not been run here. No daemon/toolchain was installed to bypass that limit.
4. Create an **empty** `/srv/acc/state`, plus separate `/srv/acc/tls` and
   `/srv/acc/secrets`, owned by UID/GID 10001 with mode 0700. Create a fresh random
   URL-safe backend token file with exclusive creation, owner 10001 and mode 0400.
   Never echo it, put it in argv, commit it or send it to the browser. The Docker
   secret source must exist and be readable by UID 10001; Compose file-backed
   secrets preserve host ownership. There is no automatic secret generation or
   credential replacement in startup.
5. Generate and review the empty-volume plan inside the image so paths/file
   identities and code hashes match the runtime. The state directory must still
   contain no files:

   ```
   docker compose --env-file runtime.env -f compose.json --profile maintenance run --rm --no-deps storage plan --root /var/lib/acc
   docker compose --env-file runtime.env -f compose.json --profile maintenance run --rm --no-deps storage initialize --root /var/lib/acc --approve-plan <reviewed-plan-sha256>
   ```

   Save the returned manifest/bundle digests into `ACC_MANIFEST_SHA256` and
   `ACC_BUNDLE_SHA256` in `runtime.env`. A partial initialization is refused on a
   later attempt; preserve it for diagnosis instead of deleting/retrying blindly.
6. Deploy the prepared gateway update to the **same private Site** using Sites'
   normal source/archive workflow. Its authenticated `/api/hosting-identity`
   endpoint returns the actual Sites-scoped ID. Pin that value as `ACC_OWNER_ID`
   on both sides; do not use the account UUID, storage owner ID or email. This
   diagnostic endpoint returns only the visitor's own identity; it grants no
   record access and has no email-based authentication fallback.
7. With the owner ID, Site origin and approvals configured, start the backend
   alone and inspect its health:

   ```
   docker compose --env-file runtime.env -f compose.json up -d backend
   docker compose --env-file runtime.env -f compose.json ps backend
   ```

   The container health probe authenticates on loopback and opens each owner
   read-only to verify readiness. There is no public health authorization bypass.
   Confirm a second process cannot own the same volume, and test a synthetic
   message across a container restart. Do not enter real records yet.
8. Create a new backup set and verify it. These commands never restore over live
   owner files:

   ```
   docker compose --env-file runtime.env -f compose.json --profile maintenance run --rm --no-deps --entrypoint python storage -m tools.hosted_backup create --manifest /var/lib/acc/metadata/owners.json --bundle /var/lib/acc/metadata/bundle.json --approve-bundle <approved-bundle-sha256> --output /var/lib/acc/recovery/rehearsal-001
   docker compose --env-file runtime.env -f compose.json --profile maintenance run --rm --no-deps --entrypoint python storage -m tools.hosted_backup verify --directory /var/lib/acc/recovery/rehearsal-001
   ```

   Each owner uses SQLite's backup API, followed by integrity, foreign-key and
   content-hash checks. Native writes can continue; this is a consistent backup
   per owner, not a claimed cross-owner transaction. Reopen the backups read-only
   in a separate test process and compare the synthetic record. Verify provider
   backup recovery on an isolated target before relying on it. Local backups
   alone do not protect against loss of the VM/disk. Enable the separately
   approved weekly provider backups; arrange daily local backup jobs and retention
   explicitly. This task enabled no timer and deleted no backup.
9. Only after the approved DNS/firewall/HTTPS exposure step, change the proxy
   listener deliberately to `0.0.0.0`, start it, and verify certificate validation
   and unauthenticated 403 responses over real HTTPS. Keep ACC's private Site
   sharing policy unchanged. Configure `ACC_BACKEND_ORIGIN`, the matching secret
   `ACC_BACKEND_TOKEN`, and `ACC_OWNER_ID` through native Sites runtime tools.
   Redeploy the private Site with that environment revision through its normal
   workflow; never insert values in browser assets or `.openai/hosting.json`.
10. Check signed-in `/api/hosting-health` through Sites, then save/reopen a
    synthetic message. Test another/missing identity and missing/incorrect service
    token. Only then is the new empty hosted workspace ready for founder use.

## Recovery and boundaries

Keep the previous image digest and matching metadata with backups. Application
rollback must not overwrite SQLite files. Code/schema/receipt mismatches refuse
startup; there is no automatic receipt refresh or migration. Restoring onto new
inodes/paths needs a separately approved recovery binding and fresh receipts;
this recipe deliberately contains no silent rebind/restore-over-live command.

The first online workspace will be empty. Existing founder conversations,
reviewed decisions, memory, approvals and local tool source identities remain
local until a separately authorized data-placement/migration task. AI replies,
subscription runtimes, local Codex tools, connected research and development
execution remain disabled here. They are separate capabilities, not consequences
of hosting the storage/API process.

References: [SQLite server deployment](https://www.sqlite.org/whentouse.html),
[Python deserialize](https://docs.python.org/3.13/library/sqlite3.html#sqlite3.Connection.deserialize),
[SQLite WAL-header caveat](https://sqlite.org/c3ref/deserialize.html),
[Docker secrets](https://docs.docker.com/compose/how-tos/use-secrets/),
[Caddy HTTPS](https://caddyserver.com/docs/automatic-https).
