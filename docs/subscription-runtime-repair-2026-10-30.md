# Subscription runtime repair — staged, not activated

Update October 31: this correction was subsequently installed with the approved
[daily-use activation](daily-acc-use-2026-10-31.md). The initial staging report below
is retained historically. No genuine completed model response is yet verified.

October 30, 2026. Scope: diagnose the founder's failed first subscription request,
correct the adapter, and verify without inference or production runtime changes.

## Evidence and correction

The failed request's ledger records `spent:true`, `status:failed`,
`error_kind:RuntimeError`, and no usage result. It failed approximately 70 ms after
reservation. The original generic error does not prove a provider request occurred,
nor establish why that particular operation failed. No raw error was retained.

A concrete protocol defect was found: ACC passed `sandbox:"readOnly"` to
`thread/start`, whose installed schema accepts `read-only`. `readOnly` belongs to
the different `sandboxPolicy.type` representation. Additionally, that binary's
legacy policy schema does not advertise ACC's attempted `access` restriction.
Removing that restriction would silently broaden reads and is not the correction.

The installed binary supports named permission profiles on both thread and turn
creation, with returned profile provenance. The repair uses that supported route:

- `CONFIG` selects `acc-reviewed-input`; it contains no `sandbox_mode` setting.
- The profile grants `:workspace_roots=read` only, denies `:root`, `:tmpdir` and
  `:slash_tmp`, disables command network access, and has no parent or platform
  defaults. Existing shell/browser/apps/MCP/plugin/hook exclusions remain.
- Initialization opts into the experimental protocol. Both creation calls select
  the named profile, without legacy sandbox arguments. The model, ephemeral flag,
  instruction-source absence, working directory, approval policy and active
  profile identity must match before `turn/start`.
- Before spending a ticket, an offline schema check inspects the digest-pinned
  executable in a disposable empty home. It requires named-profile inputs and
  output provenance; it never uses the signed-in runtime home. Unsupported clients
  fail without a new attempt being spent. Successful compatibility is cached for
  that child connection. No check runs on page opening or service startup.
- Effective configuration accepts null optional profile defaults but rejects
  extra roots, inherited profiles, network grants and legacy sandbox overrides.

Future failures retain only a fixed stage/category, allowlisted RPC operation and
bounded integer error code. Raw messages, error data, credentials and command
output are neither retained nor displayed. Safe diagnostic metadata is returned
in connection status and saved with the existing failure record and ticket ledger.
Failed attempts stay spent; saved user words are preserved; no retry is introduced.

Official references:
[app-server protocol and experimental opt-in](https://learn.chatgpt.com/docs/app-server),
[named permission profiles](https://learn.chatgpt.com/docs/permissions).
The binary-specific schema remains the compatibility authority for the pinned
client; newer documentation is not proof that a legacy field exists in it.

## Verification

Changed source files: `src/codex_plan_runtime.py` (protocol/configuration and safe
failure stages), `src/subscription_ai.py` (pre-spend compatibility admission and
failure disclosure), and `src/native_ai.py` (backend-specific failure metadata).
Regression changes are in `tests/test_subscription_ai.py` and the new bounded
schema fixture `tests/fixtures/codex-2993767bd1dfb009-inference-scope.json`.
This report, `docs/chatgpt-subscription-connection.md` and
`docs/subscription-first-use-2026-10-30.md` record the correction and its status.

Fourteen focused synthetic regressions pass: protocol/schema admission, safe RPC
diagnostics, effective configuration checks, profile substitution rejection,
unspent compatibility failures, spent delivery failures, original-word retention,
successful fake response persistence, and the directly affected API-mode failure
behavior. Tests use temporary databases and fake inference, with real client
launches prohibited. Initial test invocations needed import-path and sandbox-temp
directory corrections; the final focused run passed.

The pinned executable's SHA-256 remained
`1103e9e09c71fa2cd0afd6d8f3b9a2d63174fe8efd7cb5bd09f1cb14ef58a098`.
Offline generation included experimental fields. A separate empty-home check
passed initialization, exact effective-configuration comparison and schema
compatibility. Only `initialize`/`config/read` RPCs ran: no account, authentication,
catalog, thread, turn or provider operation. Initial configuration comparison
correctly rejected serialized optional null fields until normalization was added.
This proves configuration/protocol compatibility, not successful live inference
or actual OS enforcement of a model-requested command. Commands remain disabled.

## Activation boundary

The production service, configurations, credentials, databases, permissions,
backups and receipts were untouched. No Git capture, history import, paid API
operation, restart, allowance reset or automatic retry occurred. Prior receipt
code pins still describe the previous code and cannot be reused for this repair.

The next activation package must mechanically bind the corrected code/configuration
to new versioned configuration and four receipt copies, preserve the old spent
ledger, and request a separate one-attempt allowance if another live test is
desired. Do not renew expired source grants or expand owner/source scopes. The
existing allowance expiry is not silently extended. Changing the runtime config,
installing another attempt and one guarded ACC restart require separate approval.
The founder then reviews a fresh request for their saved words and submits it
personally. No activation or inference is authorized by these offline checks.

Gita full-history import, live Codex context delivery and Notion remain separate
unactivated work. This repair does not claim those sources are connected.
