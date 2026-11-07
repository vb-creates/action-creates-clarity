# 8023 preservation guard — bounded code repair

November 5, 2026. Code and disposable synthetic checks only. No activation phase,
live database connection, process query/stop/start, key-content access, API call,
permission change, consent change or allowance update was performed in this task.

## Evidence and diagnosis

Read the existing operator guard, its original saved r3 activation-state baseline,
the November 5 implementation/activation instructions, and the prior failed
command/report. The original traceback failed at the aggregate comparison after
`checkpoint()` and before `TerminateProcess`. It did not save the failing before
or after file map. No r3 stopped record or startup stdout/stderr files exist.
The prior follow-up comparison matched the original saved baseline.

The saved baseline contains zero-byte WALs and 32,768-byte SHM files. Its common
SHM hash is `fd4c9fda9cd3f9ae7c962b0ddf37232294d55580e1aa165aa06129b8549389eb`.
The original checkpoint uses `resume_owners` and the existing native getters.
Owner startup uses ordinary SQLite `mode=ro`; native getters can use the owner's
default `mode=rw` even for reads. These modes do not promise non-mutating sidecar
inspection. The old guard pinned only files that existed, then called those
getters between two hashes, and checked the saved baseline only afterwards.

An exact synthetic reproduction with the existing four-owner fixture and frozen
conversation pipeline produced this sequence:

1. The legacy checkpoint left empty WAL/SHM sidecars: this became the baseline.
2. A read-only SQL `SELECT` on the normal read/write connection, followed by its
   normal close, removed `founder-test.sqlite3-wal` and `founder-test.sqlite3-shm`.
3. The next legacy checkpoint recreated those two files. Its immediate
   before/after comparison therefore differed.
4. The resulting full file map matched the original baseline exactly. Every
   database file remained byte-identical, and the pending request was unchanged.

This establishes a reproducible guard defect explaining the reported pattern.
It does **not** prove the missing historical failure maps contained those exact
two paths; the old diagnostics make that attribution impossible. There is no
recorded evidence establishing a private-data write as the original cause.

SQLite documents the WAL/SHM lifecycle and describes SHM as coordination state,
separate from recovery content: [WAL format](https://www.sqlite.org/walformat.html).
Its [URI documentation](https://www.sqlite.org/uri.html) explains immutable reads
and the requirement that the underlying file truly cannot change. We retain
Windows write-denying pins and refuse nonempty WAL/journals before using them.

## Small correction, stricter checks

- New `tools/founder_onboarding/activation_checkpoint.py` provides a guard-only
  immutable read scope. It keeps the exact existing owner/receipt/context APIs,
  but inspection connections use `mode=ro&immutable=1`, an empty write authorizer,
  exact isolated owner paths, identity checks and existing Windows read pins.
  Nonempty WAL/journals or incompatible writers are refused before SQLite opens.
  Pin metadata is checked before and after each inspection connection.
- The standalone `.test-tmp/real-evaluation-activation-20261105.py` uses that scope
  for its checkpoint. It is not installed in either server. Owner permissions,
  runtime dependencies, the request, research and consent are unchanged.
- A saved-baseline comparison now runs **before** any context inspection. The
  checker cannot recreate missing sidecars and make the resulting state appear
  to match an earlier baseline.
- All original main DB, WAL, SHM, journal, backup, receipt, fixture-policy and
  fixture-ledger comparisons remain strict. No file, sidecar, region or hash is
  ignored, normalized or automatically accepted. A sidecar lifecycle difference
  already present at entry still causes a specific refusal; it does not grant
  permission to replace the baseline.
- Each file fingerprint checks file identity/size/mtime before and after reading.
  Replacement, disappearance and mid-read changes fail closed. Only the exact
  non-secret preservation filenames are eligible; credential files are refused.
- Preservation failures report phase, filename and before/after checksum or
  fixed metadata reason. Context failures report changed field names only.
  No conversation words, context values or credential bytes are logged.
  A future failure creates a new exclusive private `preservation-refused-UUID`
  JSON record and exits nonzero. It never overwrites controls or baseline.
- File comparisons also run immediately before the existing stop operation and
  after it. A post-stop mismatch returns failure without a success record, so
  the reviewed outer command's nonzero-exit gate prohibits startup.

The existing forced-stop limitation remains: this is not an authoritative HTTP
request drain or a general lossless deployment mechanism. Founder-supervised
idle/draft preservation is still required. The one intentionally pending reviewed
turn must not be cancelled. No production writer controls or hooks were changed.

## Focused verification

`C:\Python314\python.exe -B -m unittest tests.test_activation_checkpoint -v`

**12 tests passed, 17.214 seconds.** No accepted broad suite was repeated.

- Reproduces the legacy mismatch/follow-up equality using the real disposable
  four-owner checkpoint path; fixed reads preserve both absent and existing
  sidecars without altering the synthetic frozen request.
- Denies attempted writes in the guard scope; restores the original connection
  method afterwards and leaves declared permissions unchanged.
- Refuses nonempty WAL and paths outside the exact isolated fixture before
  opening SQLite; never silently ignores journal content.
- Retains strict comparison and filename attribution for main DB, WAL, SHM,
  backup, receipt, policy and usage ledger. Detects file-set and context drift.
- Detects baseline drift before context reads, in-check state changes and
  mid-read file mutation; diagnostics contain no supplied private text.
- Mocked process tests prove mismatches/uncertain identity cannot stop a process;
  a valid mocked stop is called once; a post-stop mismatch returns failure and
  creates no success record. No actual process mutation occurred.

The initial `-I -m unittest` invocation could not resolve the local tests package;
the explicit standard command above ran the 12 tests successfully. Final syntax
checks passed after removing unused code. The test fixture setup was reused;
its previously accepted tests and real provider paths were not run.

## Unchanged activation state and next boundary

Offline artifact checks verified:

- Frozen request remains 16,629 bytes, SHA-256
  `bbe1e5cb0ef4955a95feef0c6e25ea18c6da9a42d91eda48c302c970324b30bb`.
- Existing enabled r3 review digest remains
  `e9b403db3d970f1e0d27548bf1b80c497c2834405ca4bd15b36f89ab0d73e221`.
- All eight reviewed runtime dependencies and the 99-file production map match
  that review. No runtime receipt repinning or new evaluation allowance is needed
  for this operator-only correction.
- The existing allowance still has one prepared/unspent ticket, is not revoked,
  and retains its November 5, 23:59 IST expiry. It was read as non-secret metadata,
  never altered, recreated, replenished or renewed.

The corrected code is ready for a **separately approved conditional retry**, not
a claim that live checks passed. This task intentionally did not connect to any
existing owner database or run the guard against the service. Current process,
pins, full baseline, frozen pending context, authorizations and allowance expiry
must still pass at that approved execution boundary. Any drift must stop with
attribution; no automatic repair, substitution, baseline replacement or retry.

Single next founder action: approve one guarded 8023-only activation retry with
this corrected operator guard, preserving the existing one-attempt allowance and
frozen request. The exact request still requires a separate explicit in-app
checkbox and Send after review. No provider call is authorized by a restart.
If the allowance/pricing expiry has elapsed, stop rather than extending it.

## Sources and limits

Read [ACC Engineering Standard](https://app.notion.com/p/40c8dd86df1b81969047c65b92f8f405)
and [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6)
from the connected Notion source. The checklist returned October 29 as its last
edited date; its historical activation statements were reconciled with the newer
November 5 local failed-activation evidence, not treated as current success.
The full engineering playbook remains unavailable locally and was not read.
No broader strategy-first UX or product changes were included.
