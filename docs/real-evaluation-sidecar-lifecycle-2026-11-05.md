# Empty WAL/SHM lifecycle correction — code only

November 5, 2026. Existing integrated worktree, isolated 8023 evaluation only.
No live guard, database connection/mutation, process query/restart, credential
access, OpenAI/X request, allowance update or activation retry occurred here.

## Why this particular transition is safe to recognize

The original saved activation baseline and the latest attributed refusal show:

- Only `founder-test.sqlite3-wal` and `founder-test.sqlite3-shm` disappeared.
- The WAL's baseline fingerprint is the SHA-256 of zero bytes,
  `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`.
- SHM's baseline fingerprint is the known clean fixture/baseline value
  `fd4c9fda9cd3f9ae7c962b0ddf37232294d55580e1aa165aa06129b8549389eb`.
- All other tracked hashes, including all four main databases, recovery copies,
  receipts, fixture policy and usage ledger, matched. The founder rollback
  journal was absent in the baseline and remains absent.

An empty WAL contains no transactions that need replay. SHM is coordination/index
state rather than recovery content. SQLite normally removes these sidecars when
its last read/write connection closes cleanly. See the official
[WAL/SHM lifecycle](https://www.sqlite.org/walformat.html).

This proves equivalence to the reviewed persistent checkpoint under the guard's
existing SHA-256 trust model. It does not establish the historical actor that
removed the files, or prove an application-wide lossless request drain. The
existing supervised-idle/forced-stop limitations are unchanged. A future attempt
must still verify file identities, pins, integrity, all owners, the exact frozen
pending context, receipts, authorization and the unused/nonrevoked allowance.

The offline classifier accepted the saved refusal map using only existing JSON
metadata. It did not reconnect to an owner database or resample live state.

Evidence fingerprints, neither artifact modified:

- Original `real-advisory-20261105-r3.activation-state.json`:
  `a2a76e00314ad6a99e5677f721e1e27668187257965ecd84193da3c51924cddf`.
- `real-advisory-20261105-r3.preservation-refused-3634fc4d66f248a2bdf377e3fd2855ab.json`:
  `ef9c224f60482003426b0a1fbf0a211f272d6dd710515e0f05fc68dfeccd42a7`.

## Exact code correction

`tools/founder_onboarding/activation_checkpoint.py` adds
`assert_baseline_preserved`. At the **baseline-before-checkpoint boundary only**
it accepts removal of BOTH exact founder sidecars if:

1. The complete tracked file sets match, and all recorded fingerprints are valid
   SHA-256 values or explicit absence metadata.
2. The baseline WAL hash is the empty-file hash, and baseline SHM is the exact
   known clean fingerprint above.
3. Both files are now absent, with no other changed entry.
4. Founder rollback journal was absent. All four main DB/backup/receipt hashes
   and the policy/usage hashes are present and identical to baseline.

Every other state uses the original strict comparison and refuses on differences.
In particular: a missing nonempty WAL, an unknown SHM, one-file-only removal,
reappearance, a new journal, any changed main DB/backup/receipt/usage/policy,
another owner's sidecar change, incomplete file sets or uncertain fingerprints
does not qualify. No entries are removed from the comparisons.

`.test-tmp/real-evaluation-activation-20261105.py` calls this classifier only at
that boundary. It logs the explicit classification only after the existing
immutable owner/context checkpoint and strict post-read comparison pass. It
retains the actual observed file map for subsequent checks, including absences.

Checkpoint-read, immediately-before-stop and after-stop-before-start comparisons
remain byte-strict. There is no placeholder creation, baseline rewrite, checksum
disabling, automatic repair or retry. Existing read pins, empty-journal refusal,
owner identity/schema checks, context/hash checks and usage controls are retained.

Only those two guard files, `tests/test_activation_checkpoint.py`, this report and
the new r2 review were changed/added. No preview runtime or production source
file changed. All eight existing reviewed runtime dependency hashes and the frozen
16,629-byte request hash still match. Existing review, consent and allowances
were not changed. The previous r1 review is retained as historical evidence;
its operator hashes are superseded by r2 for a future separately approved attempt.

## Tests actually run

`C:\Python314\python.exe -B -m unittest tests.test_activation_checkpoint.SidecarLifecycleTests tests.test_activation_checkpoint.CheckpointIntegrationTests.test_verified_clean_pair_removal_passes_full_immutable_checkpoint_without_rewriting_baseline tests.test_activation_checkpoint.ComparisonAndStopTests.test_failed_preservation_never_opens_stop_handle_and_records_new_diagnostic tests.test_activation_checkpoint.ComparisonAndStopTests.test_post_stop_mismatch_returns_failure_and_creates_no_success_record -v`

**12 focused tests passed in 6.138 seconds.** This includes ten new lifecycle
checks and two directly affected stop/refusal checks, not a repeated broad suite.

- Actual SQLite cleanup removes the empty sidecar pair in a disposable four-owner
  fixture; the full immutable checkpoint accepts it, preserves the synthetic
  request/context and does not recreate sidecars or change the baseline.
- The exact known pair is classified without editing either input map. An exact
  unchanged map still passes with no special lifecycle claim.
- Missing nonempty/unknown WAL, partial removal, changed SHM/WAL, reversed
  absence/presence, every additional persistent/other-owner mutation, incomplete
  maps and uncertain baseline evidence are rejected.
- Changed context prevents a lifecycle success log. A new WAL appearing during
  the checkpoint is rejected by the strict subsequent comparison.
- In-window comparisons remain strict. Refusal prevents opening a stop handle;
  a mocked post-stop failure returns nonzero without a success/startup record.
  No real process stop or startup was performed.

Final Python syntax checks passed. Offline evaluation of the saved refusal
qualified as `VERIFIED_EMPTY_SIDECAR_REMOVAL`; the original request SHA-256 remains
`bbe1e5cb0ef4955a95feef0c6e25ea18c6da9a42d91eda48c302c970324b30bb`.

## Readiness and one next action

The corrected guard is ready for one **separately approved conditional activation
attempt**, using the r2 operator hashes. Actual current process/context/preservation
and consent-interface verification remains pending; no live success is claimed.

Founder approval needed: one guarded 8023-only stop/start with the corrected guard,
retaining the existing reviewed runtime configuration, frozen request and existing
one-attempt allowance. Do not reinstall/recreate the allowance or change its
November 5, 23:59 IST expiry. Any failed check stops the attempt. Expired controls
must not be renewed under that activation instruction. No OpenAI request is
permitted until the founder separately reviews and consents in ACC.
