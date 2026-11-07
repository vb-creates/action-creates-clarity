# Isolated 8023 restored — November 6, 2026

Founder authorized the narrow Windows startup comparison correction and one startup
of the already-stopped preview. No additional stop/restart cycle occurred.

Changed `.test-tmp/start-reviewed-r2-20261106.py`: the Windows subprocess audit event
contains a serialized command line, not argv. The wrapper now compares it exactly
with `subprocess.list2cmdline(reviewed_argv)`, requires the explicit approved absolute
executable, exact worktree and inherited environment, and rejects other spellings,
ambiguous quotes or extra arguments. Popen explicitly selects the reviewed executable.
The wrapper independently compares its argv with the existing binding review and
verifies the started process image/arguments. No runtime/application dependency,
request, policy, receipt or network rule was changed by this correction.

The previous refused attempt and logs remain unchanged. This separately approved
startup uses exclusive `.wrapper-r1.*` attempt/log files; another invocation would
refuse before creating an additional process.

## Focused evidence

`tests/test_r2_startup_wrapper.py`: seven focused tests passed in 0.950 seconds.
They cover canonical serialization, quoted executable/argument paths, embedded
quotes/trailing backslashes, incorrect executable/worktree/path/arguments, extras,
invalid or ambiguous command lines and unexpected environment changes. A real
Windows Popen audit event was exercised with CreateProcess mocked to raise before
target-process creation. No unrelated accepted suites were repeated.

Fresh stopped-state checks passed, then the approved wrapper independently
revalidated the unoccupied port, installed r2 digest, expiry, code/request/context,
credential metadata/privacy (not contents), databases/backups/receipts and empty
allowance before starting exactly one process.

Verified running identity:

- PID: **42976**
- Creation FILETIME: **134384076252858531**
- Image: `c:\python314\python.exe`
- Listener: `127.0.0.1:8023`
- Exact reviewed worktree/argv, r2 digest:
  `b430c29ca504a628967541990e564cca2eba125141f0bdaac32a87fcd854437d`
- Frozen body: 14,575 bytes,
  `482486052c3389bc5bca7c9ca7811856bf697c8989e318a66ad1411fbbf58a9b`

Post-start preservation passed for all four isolated owner databases, backups,
receipts, fixture policies/usage, the old review/spent allowance/original request,
and the reviewed r2 context. Founder-test still has one conversation and 11 turns;
the other three isolated stores have zero conversations/turns. No thinking or
finalizing operation exists. New r2 ledger remains byte-identical to installation,
empty, unrevoked and unused: **one attempt remaining**, expiry Nov6 23:59 IST.
No allowance was renewed or replaced.

Non-billable loopback checks returned `/health` HTTP200, manual journey true,
real model enabled, fixture false and live databases used false. Unauthenticated
`/workspace` returned HTTP403, preserving the browser-session boundary. Readiness
did not claim the founder browser, submit a message or invoke a provider. Database,
backup, receipt and control checksums still matched after these GETs.

## Founder inspection and limits

Open `http://127.0.0.1:8023/onboarding` in the founder browser to obtain this process's
local session, then return to the existing TODAY experience. Conversation/task
records survived; the previous process's ephemeral browser cookie is renewed.
No actual question or paid consent was submitted by the operator. No credential
contents were read; no OpenAI/X call, source integration, production/8012 change,
migration, merge or deployment occurred.

The corrected r2 Send implementation is loaded through the verified launch and
pinned startup dependency checks. This is readiness evidence, not a successful
real-AI evaluation or founder acceptance of marketing advice. Real provider access,
AI response quality and sufficiently current explicitly authorized project/marketing
context remain unverified. The founder's next product priority is that context;
this startup task did not implement it. Any context change requires fresh review
before using the old frozen request, rather than silent substitution.

Private metadata evidence remains under the existing protected founder preview
directory: `real-advisory-20261106-r2.launch.json`, `.post.json`, and the separate
`.wrapper-r1.startup-attempt.json` / stdout / stderr logs. The non-billable readiness
script is `.test-tmp/check-r2-readiness-20261106.py`.
