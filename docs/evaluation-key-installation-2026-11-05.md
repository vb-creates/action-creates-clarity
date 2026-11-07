# Private founder-evaluation key installation

Prepared November 5. **Awaiting founder input; not installed or bound by Codex.**
The new credential is separate from the unverified October key. This procedure
does not revoke, overwrite, read or copy any existing credential.

## Run privately

1. Use your ordinary local Windows desktop, outside the Codex terminal, screen
   recording and screen sharing. Do not send the key or its creation dialog here.
2. Press **Win + R**, paste this command, and press Enter:

   ```text
   "C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0\tools\founder_onboarding\install-evaluation-key.cmd"
   ```

3. At **Paste ACC-Founder-Evaluation key here (masked)**, privately paste only the
   newly created key, then press Enter. Only asterisks appear. Never append the
   key to the launch command or paste it into Codex chat/terminal.
4. Success prints non-secret JSON with `present:true`, `nonempty:true`, privacy
   `protected owner and SYSTEM only`, `bound:false`, and `api_requests:0`.
   Close the window. Report only that installation succeeded, not a screenshot
   of the key or its value. Clear the clipboard after your private transfer.

Escape or Ctrl+C cancels. A redirected/noninteractive terminal is refused before
input, with no echoed-input fallback. On failure, do not retry by overwriting a
file or pasting a key into a command. Request a metadata-only check.

## Exact destination

```text
C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0\.tmp\founder-onboarding-dcd0ae1b34484cf29ccd62f0df317727\openai-founder-evaluation.key
```

The existing preview folder and its parent pass the established path/privacy
guard. The new file receives a protected DACL granting only the current Windows
owner and SYSTEM full control **at exclusive creation**, before any secret bytes
are written. It is a plaintext credential file protected by Windows access
controls, not a claim of encryption at rest. The directory and `*.key` are Git
ignored. The installer never changes an existing ACL or receipt.

## What the installer does

- Uses the installed Python `C:\Python314\python.exe` with `-I -S -B`: ignores Python
  environment/module-path overrides and disables site customization and bytecode writes. No dependencies
  or provider SDK installation.
- Accepts a single-line value only through Windows no-echo console input. It
  never accepts the secret as an argument, environment variable, clipboard API,
  form field, file import or stdin pipe. Command history contains only the
  launcher path. Queued input is flushed before returning to the shell.
- Validates a bounded key-shaped value locally, without claiming API validity.
  Uses a write-only `CREATE_NEW` Windows handle with no sharing. Existing files
  and creation races fail closed. No secret read-back, hash or transmission.
- Flushes the file before success and verifies only path, ACL and nonempty-file
  metadata. Mutable input buffers are cleared on success/failure; this is not
  a claim that Python/the OS can guarantee complete process-memory erasure.
- Emits only masks, fixed diagnostics and non-secret metadata. Exceptions and
  supplied arguments are never echoed in error messages. No log files are made.
- Its process audit rejects network/DNS, child processes, SQLite connections
  and Python credential-content opens. The controlled native writer has write
  access only. No service, runtime policy, allowance, source grant or binding is
  changed; no API test occurs.

If writing/verification fails after exclusive creation, an incomplete **new**
protected file can remain. The installer leaves existing files alone and refuses
automatic overwrite/removal. Request metadata review before any cleanup/retry.

## Metadata-only check

This command does not prompt, create a credential, read its contents or contact
OpenAI:

```powershell
& 'C:\Python314\python.exe' -I -S -B 'C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0\tools\founder_onboarding\install_evaluation_key.py' --check
```

`bound:false` records that this installer does not configure use of the key.
No runtime binding or API validity is inferred from file existence. Before user
entry, the checked state is `present:false`, protected destination verified,
no model request, and no binding. Port8012 and all services were untouched.

## Focused verification

`python -B -m unittest tests.test_evaluation_key_installer -v`: **8 passed** with
disposable, separately protected folders and explicitly synthetic values:
exclusive write/ACL verification/buffer clearing, overwrite refusal before
prompt, metadata checks without content reads, invalid input and cancellation,
redirect refusal before input, masked output/queued-input flushing, creation
race refusal, and rejection of unexpected access rules. Actual destination
`--check` passed without creating the new key file. No real secret was supplied
to tests or Codex. Real founder console interaction remains to be performed.

Files added: the Python installer, its `.cmd` launcher, focused installer tests,
and this guide. Existing provider, catalog, UI, databases, permissions, receipts,
hooks and MCP bindings remain unchanged. The separate approval boundary remains
**binding and using this credential for a reviewed real-AI request**.
