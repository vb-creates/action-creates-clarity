# Daily-use context corrections — 31 October 2026

Status: code corrections prepared and synthetically verified; **not activated**.
The existing daily-context service continues running. No new restart, production
database/configuration/receipt change or AI request was performed for this work.

## What the founder's first conversation established

- The exact reported ACC conversation has saved subscription-powered replies.
  It includes native memory and captured Codex excerpts. The service records two
  known source chats and an actual event delivery at 06:35 UTC on 31 October.
  That is evidence of delivery, not complete history or intermediate tool coverage.
- Notion OAuth completion was real, but every inspected reply lacked Notion
  context. The old error handler discarded the reason, so the original failure
  cannot now be identified conclusively from those saved diagnostics.
- One bounded foreground check using ACC's own Notion client, approved policy
  and saved sign-in successfully checked the workspace/access, searched ACC and
  read three pages in 18.73 seconds. No token or page text was printed; a
  read-only credential-store wrapper refused credential writes. No model request,
  private database read, permission change or source renewal was performed.
- Source access still expires 29 November 2026 at 23:59:59 IST. No old Git grant,
  Gita import, BUILD-owner access or additional billing path was activated.

## Corrections in code

- `src/notion_context.py`: distinguish sign-in loss, access denial, rate limiting,
  timeouts, protocol/validation errors using safe codes; never expose upstream
  payloads. Keep freshly read pages when a subsequent optional fetch times out,
  and label partial coverage. Do not substitute earlier pages. Bound a foreground
  protocol retrieval to 25 seconds plus the current bounded network operation;
  reuse initialized protocol/tool metadata, while checking workspace/access and
  fetching current source text on every Send. A failed retrieval invalidates
  protocol metadata for the next foreground attempt; there is no automatic retry.
  Prefer an exact-title match among the same three search results.
- `src/today_project_context.py`: distinguish a valid evidence envelope exceeding
  its existing byte limit from a failed source. Notion/history adapters can omit
  lower-priority excerpts with explicit coverage notices. Unicode regressions
  reproduce why valid context could previously disappear at this boundary.
- `src/project_history.py`, `src/project_history_evidence.py`: reserve a place for
  the newest delivered Codex final report, even without query-word overlap,
  alongside relevant historical matches. Retain dates, hashes, speaker, source
  extent, revocation, version fences and reported-evidence labels. Scan at most
  80 candidate pages; preserve the newest selected report when reducing exposure
  to the existing envelope budget. No history records are edited or deleted.
- `src/native_ai.py`, `src/today_context.py`: distinguish supplied captured-event
  excerpts from unavailable intermediate Codex tools/live Git. Newer reports can
  correct older reports without becoming independently verified completion.
- `src/codex_plan_runtime.py`: reuse fresh cached metadata during preparation,
  keeping the mandatory fresh account/quota check immediately before inference.
  Consume the supported matching-thread/turn token-usage notification when
  supplied; missing usage remains unknown, not zero or a guessed balance.
- `src/static/native-brain-dump.js`: show context preparation separately from
  reply generation; remove the misleading unsent claim while a Send is underway;
  disclose reported last-reply token counts under the existing context panel.

No inference streaming or guaranteed response-time target has been implemented.
Connection setup savings are tested synthetically, not measured after activation.
The original live Notion failure is not claimed to be conclusively fixed.

## What ACC can and cannot inspect

`src/workspace_context.py` now implements a read-only project view in code. It is
**activated under the founder-approved exact-file source grant on 31 October
2026**. The source uses existing HistoryPolicy/ProjectHistory owner and
revocation checks and the existing typed envelope; no new database or schema.
`tools/private_acc.py` accepts an explicit policy and approval hash, binds it to
the subscription owner/manifest and constructs it without source reads on startup.
NativeAI preparation includes current file excerpts automatically for relevant ACC
questions, with whole-file SHA-256, original file modification dates, capture dates,
line/character bounds and explicit source-versus-report labels. The next question
reads authorized file changes; existing tickets retain their exact frozen input.

The grant lists at most 24 exact source/document/test files in the current integrated
worktree. It excludes directory discovery, links/junctions, parent traversal,
unlisted paths, oversized/nonregular files and potential credential literals.
Maximum read is 1 MiB per file; source snapshots expire after 300 seconds. Four
bounded excerpts are reduced if necessary under the shared request ceiling.
Budget reduction occurs only before ticketing and retains omission notices and
source provenance. Cached snapshots are not silently refreshed during Send/save.
Disconnect uses existing durable source revocation and retains saved conversations.
The ordinary daily Send stays unchanged; disclosure/disconnect use the existing panel.

Live browser screens, test execution and commands remain unavailable to ACC chat.
Codex can perform authorized inspections and report their results into the existing
event feed. Reading test source does not prove a passing test. Newer captured reports
retain their reported status rather than becoming independent verification.
The existing evidence does not support a whole-product completion claim across
Brain Dump, POSTS, BUILD, LEARN and PEOPLE/NETWORK.

## Verification and activation boundary

**87 focused Python regressions, 26 frontend regressions and 29 synthetic service-identity checks passed.** No model
provider was used. The focused Python regressions cover partial Notion retrieval, safe errors, Unicode
exposure bounds, newer report selection, protocol metadata reuse, token usage,
exact-request checks, revocation, owner isolation and saved words. Browser tests
cover ordinary Send, pending requests, drafts and usage disclosure. All model
transports in these tests are synthetic.

The project-view tests exercise the actual native preparation/ticket/save path,
source expiry/revocation, wrong-owner rejection, exact frozen-input reuse, next-use
file updates, source byte-budget reduction, linked/oversized/unlisted/private path
refusal, credential withholding and the guarded launcher without startup reads.
Reviewed policy rebinding also retains prior revocation hashes and the existing
Notion credential binding. No OAuth token or credential file needs to be rewritten
just to update receipt/manifest bindings.
The startup comparator now identifies path arguments by the approved value rather
than legacy fixed positions, retaining exact comparison of every flag/value. The
earlier mismatch was reproduced using identical approved commands; a subsequent
authorized read-only native comparison found the actual running launch matched.
The resumed release includes the separately requested chat-interface changes.
Its regenerated package retains exactly the originally approved 24-file source
scope and source expiry; no Git/history/BUILD scope is added.

The completed founder-approved operation created versioned receipt/manifest
copies repinning only these reviewed dependencies; rebound the existing source
and subscription policies and two gated hooks to that manifest without widening
their scopes or expiry; preserved the current complete allowance ledger; completed
official review of changed hook bindings; and used one guarded local restart.
The installed scope is read-only access to the exact reviewed ACC files, with
the same `native-later` consumer, `today_project_context` purpose and expiry of
29 November 2026 at 23:59:59 IST. Existing Notion/Codex scopes and expiries are
unchanged. All four database bytes, schemas, identities and ACLs matched before
and after activation. Existing receipts, policies, ledgers and backups were
preserved, and four new backups were created. The ten currently spent requests
remained counted; no request was prepared or sent. Codex user settings changed
only for the two approved commands and their official trust hashes.

The installed manifest hash is
`0bc4395434815b7e94ba3258ee9024aa6ba7fe79674d550e0ae263bebe311257`.
The resumed r4 package retains the original approved plan binding and exact
24-file source scope. Activation evidence is in the ignored
`.test-tmp/daily-context-reliability-20261031-run-r4/` directory. The new process
was verified at port 8012 under PID 39340, a point-in-time observation rather than
a permanent identity. Subscription metadata reported ready at 12:11 UTC.

No source capture occurs on startup. A founder's next relevant Send is required
to verify delivery of current project excerpts in a real response. Current Notion
page retrieval and a new natural event through the rebound Codex hooks have not
yet been verified. Existing successful pre-update replies and earlier Notion
reads do not prove this updated full flow. No AI conversation was sent on the
founder's behalf.
