# Portable ACC backend prepared — 2 November 2026

The next deployment can use the existing ACC Python application independently
of the founder's computer. No backend was deployed during this task, and the
existing Sites version/audience/runtime environment were not changed.

## Architecture chosen

One small Linux VM, local durable SSD storage, one bounded ACC Python process,
and Caddy HTTPS ingress. The existing owner-private Sites Worker remains the
browser gateway. SQLite and ACC's original owner/review/data code remain intact.
No Postgres rewrite, multi-host SQLite, public tunnel, external data copy or
new application prototype is involved.

Suggested first host: DigitalOcean Basic Regular 1 vCPU / 1 GiB RAM / 25 GiB SSD,
$6/month plus $1.20/month for weekly provider backups, approximately $7.20/month
before tax, domain charges and overages. Provider/region/domain/budget must be
approved before provisioning. Prices checked against the
[official price table](https://www.digitalocean.com/pricing/droplets).
This recommendation is for an initial low-traffic, empty single-founder workspace.

## Code implemented

- `tools/hosted_owners.py`: portable read-only history adapter. It reuses the
  original receipt/schema/backup/code validator and SQL authorizer while using
  a hash-pinned private in-memory SQLite snapshot. Pending WAL/journal data,
  changed source bytes/identity/sidecars, missing approval, and snapshots over
  16 MiB are refused. Memory snapshots are query-only; the original disk bytes
  and their WAL mode are unchanged. Every writable owner still uses the existing
  file-backed adapter. The Windows lock class is restored before serving and
  the ordinary Windows startup never enters this adapter.
- `tools/hosted_storage.py`: separately approved initialization of four **new,
  empty** owners using ACC's existing schema. No source-record seeding, import,
  migration, overwrite, adoption or automatic receipt refresh. The hosted bundle
  pins the manifest, read-only source hashes and hosted boundary code.
- `tools/hosted_runtime.py` and updated `tools/serve_sites_backend.py`: secret-file
  support, default loopback binding, explicit isolated-container binding,
  four-request concurrency, bounded socket timeouts, process ownership lock,
  graceful drain, and retained offline/provider/network guards. Server startup
  opens existing owners only, after checking exact approvals and configuration.
- `tools/hosted_backup.py`: SQLite-consistent backups into new directories with
  integrity, foreign-key and file-hash verification. Backup verification does not
  overwrite live files. No automatic restore/rebind/deletion or external upload.
- `deploy/acc-backend`: Dockerfile, Compose JSON, Caddy configuration, environment
  names and an executable deployment procedure. Backend has no host-published
  port and only an internal network; the proxy is the HTTPS ingress. Containers
  run as UID 10001 with read-only root filesystems and dropped capabilities.
  History, approval metadata and initial backups are read-only mounts; native
  owner files persist outside the container image. Secret is mounted separately.
- `tools/prepare_hosted_bundle.py`: allowlisted, source-only build context and
  source hash manifest. It excludes private/runtime material and refuses an
  existing output directory. Only the new synthetic checks are included.
- Prepared gateway additions: authenticated `/api/hosting-identity` exposes the
  visitor's own Sites-scoped ID for explicit binding, and `/api/hosting-health`
  verifies the actual authenticated Python/storage hop. Configuration status
  remains distinct from backend readiness. No email fallback or auth bypass.
  These gateway additions are **local preparations, not deployed changes**.

All existing `src/` files and the original private owner runtime were left
unchanged. No production database, receipt, permission, source identity, approval,
connection or local service was inspected/rebound/migrated/restarted. New receipts
and storage in tests describe only disposable synthetic owners.

## Verification performed

Ten new backend cases passed across focused runs:

1. Empty-only explicit initialization and code approval binding.
2. Portable snapshot integrity/read-only enforcement and unchanged Windows pin.
3. Pending WAL and same-mtime content tamper rejection.
4. Failed startup restores the original Windows dependency and retains receipts.
5. Writable persistence and owner isolation inside the existing offline runtime.
6. Consistent backup/read-back and tampered-backup rejection.
7. Secret-file configuration and refusal of weak/ambiguous credentials.
8. Actual service → Sites gateway readiness, raw-message save, process restart
   and exact saved-message read-back.
9. Bounded snapshot size before loading bytes.
10. A second service process is refused ownership of the same storage.

Three packaging/configuration checks passed: source-only export, no published
backend port and read-only protected mounts, and proxy configuration exclusions.
Two new gateway binding/readiness cases passed. Syntax and Worker artifact
checks cover the new source. Previously accepted broad ACC suites were not rerun.
Only focused tests affected by a new change/failure were repeated.

The portable adapter and real Python service were executed on Windows using the
portable code path, independently of the Windows read-only lock. **Linux image,
Docker Compose, Caddy configuration execution, Linux `flock`, and real HTTPS
were not executed here**: Docker is absent and WSL reports not installed.
Do not interpret JSON/static configuration checks as a successful container build.
The procedure contains mandatory Linux/container/TLS gates before real use.

## Sign-in diagnosis

The founder's screenshot shows the deployed ACC interface after browser sign-in,
with the expected hosted-backend-unavailable notice. The native Sites tool still
reports the same active version and one-user custom audience.

Worker logs at `2026-11-02T04:20:43Z` (09:50:43 IST) show:

| Route | Status | Request ID |
| --- | --- | --- |
| `/api/hosting-status` | 200 | `e3cb1927697f863647f18cd7797134b6` |
| `/api/config` | 503 | `4efb6078fc575b23ff1eb86c659a58b3` |

In the deployed gateway, the first result requires authenticated request identity;
the second is its deliberate missing-backend response. Both requests completed
without a Worker exception. This supports successful sign-in followed by the
known missing Python configuration. Some earlier automation/crawler requests
were refused with 401; authentication was not relaxed to accommodate them.

The earlier 400 was observed at OpenAI's `auth.openai.com/choose-an-account`
page, before ACC's Worker. It reported an HTML/expected-content-type error.
No authentication-service logs or response trace are available, so the precise
underlying cause is **unknown**, and no code fix is claimed. Available evidence
shows subsequent sign-in succeeded. No connection/credential repair is needed
on that evidence and none was attempted.

## Exact next approval and remaining limits

Approve provisioning the selected Linux VM and provider backups within an agreed
budget, the selected region and backend subdomain, authenticated HTTPS ingress
on ports 80/443, deployment of this source with a **new empty workspace**, and
updating/binding the existing owner-private Site. Do not authorize migration,
AI/provider billing, public app sharing or broader tool permissions implicitly.

Then run the Linux/container tests, build and pin official image digests, initialize
and review the fresh volume, configure a new secret plus the exact Sites owner ID,
validate backup recovery and real TLS, and connect the private gateway. The
[deployment recipe](../deploy/acc-backend/README.md) gives exact commands and
failure gates. These actions require account access, a usable subdomain and the
founder's explicit deployment/spending approval; no external resource was created.

The first hosted workspace will have no historical founder records. Existing
private history and accepted decisions stay local until separately authorized
data placement. AI replies, subscription runtimes, local Codex tools, connected
sources and development execution remain outside this deployment's capabilities.
Hosting the existing storage/API process does not activate those services.
