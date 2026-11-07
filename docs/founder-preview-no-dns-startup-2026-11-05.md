# Founder preview startup without DNS — code verified, not started

November 5, 2026. Existing integrated worktree. Only the isolated founder preview
HTTP initialization was changed. Neither port 8023 nor port 8012 was started,
stopped, restarted or queried in this task. No founder database, baseline,
conversation, receipt or allowance was modified. No API credential contents were
accessed and no OpenAI/X request was sent.

## Exact failure

The recorded `real-advisory-20261105-r3.stderr.log` and the installed Python 3.14
source agree on this call chain:

`runtime.main → BoundedServer.__init__ → TCPServer.__init__ → HTTPServer.server_bind → socket.getfqdn('127.0.0.1') → gethostbyaddr`.

`C:\Python314\Lib\http\server.py:150` calls `getfqdn` to populate the HTTP server's
display name after the underlying TCP bind. A numeric loopback bind therefore
still triggers reverse DNS. The unchanged ACC audit guard correctly rejects the
`socket.gethostbyaddr` event before resolution. Constructor failure closes the
socket through the standard `TCPServer` exception path. The earlier activation
passed preservation and stopped the old preview, but the replacement never
became available for founder use.

## Small preview-only correction

`tools/founder_onboarding/runtime.py` now defines `FounderPreviewServer`, a
subclass of the existing bounded server. Its `server_bind`:

- Requires an IPv4 socket and literal `127.0.0.1`; wildcard addresses, hostnames
  and IPv6 addresses are refused before TCP bind.
- Calls `TCPServer.server_bind` directly, preserving normal socket options,
  binding, assigned address/port, and constructor cleanup.
- Sets HTTP `server_name` to the known literal address and `server_port` to the
  actual bound port, avoiding `HTTPServer`'s unnecessary name resolution.

The existing main path uses this subclass with its unchanged exact
`('127.0.0.1', 8023)` address and eight-request bound. The existing process-local
audit still authorizes only that configured loopback bind, and still denies DNS,
other connections, credential reads, subprocesses and unrelated database access
outside the existing separately consented fixed-provider fence.

`install_isolation`, provider transport, consent, key reader, owner routing and
preservation logic are unchanged. No network exception, resolver monkeypatch or
global HTTP server modification was introduced. `tools/hosted_runtime.py` and
the 99-file production code map are unchanged.

## Focused tests actually run

`C:\Python314\python.exe -B -m unittest tests.test_founder_preview_startup -v`

**4 tests passed in 4.552 seconds**, plus final Python syntax checks.

- The original shared server reproduces the blocked reverse-DNS failure under
  the actual unchanged audit guard. The corrected constructor completes real
  socket bind/listen initialization on an OS-selected disposable loopback port
  with zero startup DNS calls, both without an evaluation adapter and with the
  existing unarmed evaluation egress object. No serving loop/provider is started.
- Nine synthetic audited events are denied in each child: reverse/forward/name/
  address resolution, an external connection, wildcard/wrong-port binds,
  unrelated database access and a key open. These events perform no OS lookup,
  external connection, database opening or credential read.
- Nonliteral loopback addresses are refused before bind. The existing request
  bound, non-daemon request threads, HTTP metadata and socket cleanup remain.
- The actual `runtime.main` initialization is exercised with synthetic metadata
  and mocked owner/handler dependencies. Its exact 8023 configuration is checked,
  then a test-only factory maps it to port zero under the actual guard configured
  for zero. Constructor/bind/listen are real; `serve_forever` is mocked. Neither
  protected port is opened and no founder record is read.
- A bind error closes its socket and propagates once, without DNS or retry.

No broad accepted suite was repeated. These checks verify startup mechanics and
unchanged refusal behavior, not a live founder session or real advisory quality.

## Code pin and remaining activation boundary

The only changed reviewed runtime dependency is `tools/founder_onboarding/runtime.py`:

- Old SHA-256: `38a68d34bd24b57764e3d43749ec557425b6eb1d40bcab2b2adeda21d163ec0b`.
- New SHA-256: `482827a277597b849f13cc7cf11cb828f614c4db1639d4e97781e1b1ee20e8b0`.

The existing installed r3 review is deliberately untouched and still pins the
old runtime. It must refuse the changed code. A startup using that unchanged
review is **not ready**, even though the DNS fix is synthetically verified.

A new **review-only, uninstalled** proposal is prepared in
`.test-tmp/real-evaluation-loopback-startup-20261105-r1/`:

- `runtime-review.proposed.json`: exactly the existing review with only this one
  dependency hash changed. No request, ticket, owner, source, scope, limit,
  expiry or credential binding changes.
- `binding-delta.json`: exact old/new review and allowance-policy digests. The
  existing ledger would require only its policy binding to match the approved
  code; every other field, ticket, revocation and spent/usage state must remain
  unchanged. The actual allowance was neither read nor modified in this task.
- `REVIEW.md`: the precise approval and stopped-state startup boundaries.

The frozen request remains the same 16,629-byte/hash binding in both records.
The original request file was not opened or changed in this task. No credential
value is present in the proposal, and the proposal path is not a loadable runtime
review path. It does not activate a policy or create an allowance.

Next founder action: review/approve the exact code-pin and existing-ledger binding
delta, plus one guarded **startup** of the already-stopped 8023 preview. Do not
run another stop against historical PID 38956. Before startup, verify the actual
stopped/listener state, original stop/baseline preservation, exact frozen pending
request/context and current unused/nonrevoked allowance. Stop on any mismatch;
do not renew the existing November 5, 23:59 IST expiry or replenish allowance.
The paid request still requires later explicit in-app consent. No live startup
or activation was performed or claimed by this report.
