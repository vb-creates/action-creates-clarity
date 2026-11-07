# TODAY narrow-screen review and new activation proposal — November 3

Status: targeted CSS correction implemented; synthetic checks passed; new proposal
prepared and offline-verified. Nothing activated. Founder approval applies to the
overall screenshot visual direction, not live behavior of this new version.

## Sources

Reread the updated [TODAY UX specification, including founder screenshot review](https://app.notion.com/p/40d8dd86df1b81928d3bfdb450ec8362),
[marketing decision](https://app.notion.com/p/40c8dd86df1b81f7a6ccdbff0ee283df),
[engineering standard](https://app.notion.com/p/40c8dd86df1b81969047c65b92f8f405),
[root vision](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300),
[Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6),
current code and today-conversation-ux-2026-11-03.md. The older checklist status is
reconciled with the November 3 activation record, fresh service metadata and the
founder's speech/highlight observations. The full engineering Markdown playbook
is still unavailable locally and was not read. No new Notion records were written.

## A–B. Actual overflow and exact correction

The screenshot viewer alone cannot establish webpage overflow. This review found
actual initial-page overflow at 625px: document scrollWidth=627 versus
clientWidth=610 (15px of the 625px viewport is occupied by the vertical scrollbar).
The sidebar also measured 627/610. Its single-row flex navigation measured
scrollWidth=611/clientWidth=578, starting 16px from the edge; the final Memory link
extended to x=627. The hero, main, shell and details were within their containers.
Thus the problem was not solely a screenshot-viewer artifact. The earlier report's
blanket no-horizontal-overflow statement is superseded by these measurements.

Only production change this pass: src/static/today-conversation.css, one scoped
flex-wrap:wrap rule for body:has(.today-conversation) > .sidebar nav inside the
existing max-width:820px media query, plus its explanatory comment. No overflow-x
concealment, clipped navigation, new homepage design or other workflow change.
All six links remain visible; Memory wraps onto the next row when necessary.
Existing standalone chat/other-page styles are untouched.

## C. Focused synthetic evidence

Used the existing preview_today_marketing.py server, disposable synthetic owners,
offline_runtime and the actual original conversation/receipt routes. The controlled
synth fixture drives the existing utterance callbacks; no model or microphone
capture starts. Evidence is in today-overflow-review-2026-11-03.json.

| View/state | Document scrollWidth / clientWidth | Result |
| --- | --- | --- |
| Before correction, 625px entry | 627 / 610 | Navigation causes real overflow |
| After correction, 625px entry | 610 / 610 | No overflowing visible element |
| After correction, 640px entry | 625 / 625 | No overflowing visible element |
| 640px briefing, actual callback signal | 625 / 625 | One highlighted section; wheel scrolling works |
| 625px completion / correction / refresh | 610 / 610 | Exact receipt and correction controls usable |
| 1440px briefing | 1425 / 1425 | Highlight, stop and real text composer usable |
| 1440px completion/correction and tools | 1425 / 1425 | Correction retained; composer enabled |
| 625px expanded conversation tools | 610 / 610 | Tool content 548 / 548; no visible overflow |

The 1px screen-reader-only labels intentionally contain clipped accessible text;
they do not extend the document and are not broken visible content.

Speak to me opens the same native conversation and briefing. Type to me focuses
the existing conversation-text, stops playback and issues no additional opening
when already open. Repeated Speak/Type preserved a single opening request in the
fixture counter. A synthetic Send saved exactly one user turn; refresh found one
copy in the same conversation, with correction history retained. Completion and
undo were exercised at narrow and desktop sizes. The original microphone control
was enabled and exposed its existing privacy/status descriptions at both widths;
no permission prompt or capture was invoked. Keyboard Tab reaches Type to me,
and the owner dropdown stays within the viewport. Vertical document scrolling,
focus and text fallback remain usable.

No accepted broad test suites were repeated. Device audio/transcription, touch,
screen-reader use and live AI response quality remain unverified for this code.
The existing earlier founder audible speech/highlight acceptance is preserved as
historical evidence, not re-labelled as acceptance of this new presentation.

## D. New proposal and verification

Workspace proposal: .test-tmp/today-conversation-activation-20261103-r1/.
It was prepared from the currently installed metadata, not substituted from the
previous bundle. Private metadata is stored only in a current-user DPAPI encrypted
artifact set. No proposed private control directory was created or installed.

- Artifact-set SHA-256: 81dfaa2400b8c159bb86926a5aed0ef2c387cf97bccdac7a6e63b003163b8364.
- Application code-map SHA-256: 56244e7a9a3acc8e23c5a7b9f3aa762056c882e217cc232b024a4f9d2a75e4e0.
- Verifier SHA-256: 9138369fa14b2b2f3843825bc72222fafce18e7338e3ce574509e3962c500b99.
- Proposed manifest: 901d48551cedd7c8af5c7f53291df2b06013256be7048bd082ed7889951136fd.
- Proposed private control destination: C:\Users\Vaibhav\Documents\ACC-Private\access\today-conversation-20261103-r1.

Fresh read-only identity check at 03:55:34 UTC / 09:25:34 IST verified loopback
127.0.0.1:8012, PID 1984, creation FILETIME 134381471399333666, integrated worktree,
C:\Python314\python.exe and the exact installed 37-argument command. The selected
daily workspace remains native-later; primary historical owner remains history.
Installed manifest remains 4e5313cf08f0a9ea8a2d179fe3c2c5cbaee3f64dbb079b17593b52e74ccf405d.

### Four proposed owner receipts

Only code_hashes and receipt_sha256 change. Source identities, backups, schema
pins, permissions, roles and every other receipt field are preserved.

| Owner | New semantic receipt digest |
| --- | --- |
| history | cf79b51bf6c755344bc3d1b8e281921f94b173eb361f4a5b10267583bffcf4b9 |
| native-early | 115c8eff8c264f5ece39076374a93439d43015fb493d9a7ba18445ccaf0e9471 |
| native-later | d5e701607c7d14d2c31dfc321bad57324465d45514094c19e8bf14cf84a6405d |
| founder-writing | 86d3fa3cb5ae0222af1a9b76765be76e33c81edc29a625905502df9facc99aa3 |

The 99-file application map differs from all four installed receipts at exactly
five paths: src/owner_routes.py, src/static/app.js, src/static/today-conversation.js,
src/static/today-conversation.css, src/today_marketing.py. The unchanged speech
adapter and native conversation controller remain pinned.

Seven policy copies retain identity, permissions, scopes, expiry, request bounds,
runtime/account/model configuration and historical approval compatibility. Only
manifest bindings, predecessor revocation lineage, the handoff's Codex policy
digest and versioned allowance path change where required. All 32 allowance
tickets and 32 spent attempts are retained, with zero pending requests observed;
the proposed ledger changes only its policy binding. Any later usage invalidates
this frozen snapshot and requires a reviewed update, never a reset.

The two worktree-gated UserPromptSubmit/Stop hooks get the new control path,
manifest and Codex policy digest; the publisher implementation is unchanged.
Current hook configuration SHA matches the earlier official trust record.
Patch simulation changes no unrelated TOML. The reviewed-business MCP keeps
source=codex and only its four manifest/policy path/hash bindings change.
New hook commands need official review/trust after separately approved installation;
old trusted hashes must not be copied or assumed to authorize them. Current and
proposed configuration hashes/bindings are in review-dependencies.json.

The sealed full PowerShell command is review/launch-command.txt. It has exactly
37 arguments, retains --today-marketing once as the final argument, and uses
matching staged paths/digests. The actual launcher parser passed with execution
stubbed; no launch was run. There is no new flag or launcher-contract change.
24 sealed artifacts, four receipts, all policy deltas, complete usage preservation,
code/verifier pins and hook/MCP patch simulations passed the focused offline
verification. See offline-verification.json and bundle-seal.json.

### Existing recovery set and remaining prerequisites

The four-owner recovery set is the November 3 07:31 IST set under
C:\Users\Vaibhav\Documents\ACC-Private\backups\four-owner-20261027T094933Z-41c123cf\reviewed-preparation.
Prefix: today-marketing-20261103T020141Z-78122248-.
The verification manifest still matches SHA-256
800039c1da8e85549d55d883623b03f85089a2a86798be218e16611e93b67d02.
Its recorded integrity/FK/schema/owner checks established all four as suitable
for recovery then. Exact backup paths/checksums are included in the new encrypted
reference and sanitized review-dependencies.json. Database/backup bytes were not
opened or rechecked in this preparation.

Before cutover, preserve all old backups and receipt backup bindings; reverify the
four exact file checksums/identities/privacy controls and safe read-only integrity,
FK/schema/owner metadata with the established read pin. Stop on locks, WAL,
sharing or access failures. The set predates later founder activity: agree whether
that recovery point is sufficient, or separately approve a new consistent backup.
No restore or backup replacement belongs to activation.

**Proposal files are complete and verified, but activation readiness is conditional:**

1. Decide recovery behavior. The earlier 36-argument feature-off command disables
   the already-active marketing milestone; it is not an equivalent UX rollback.
   No verified previous-code archive was identified in the inspected workspace
   review areas. Prepare/review that archive, or explicitly accept degraded
   feature-off recovery as a separate contingency. Neither another restart nor
   disabling accepted functionality is automatic.
2. Complete a fresh bounded preservation preflight: service and selected owner,
   live database/backup metadata/integrity under existing guards, revocations,
   historical handoff approvals, pending work and allowance freeze. This pass
   inspected no private conversation or live database content.
3. Recheck all code, bundle, config and control preimages immediately before any
   separately approved installation. Stop if they drift; no automatic repair or
   resealing. Rebound-hook official trust is a later installation-stage check.

The business-context bridge expired October 30; the external Codex-only grant
expired November 2 at 17:00 IST. Both remain expired in the proposed copies.
They are not required for local TODAY briefing/completion/conversation activation.
Their externally reviewed context/proposal functionality remains unavailable;
separate native history, captured Codex and other active scoped context policies
are not silently disabled or broadened to bypass those grants.

## E. Exact separate approval scope

After the prerequisites pass: install only the four reviewed versioned receipts,
ownership manifest, seven matching policy bindings, usage-preserving ledger and
two hook/gate files at the stated private control destination; patch only the two
named hook commands and four MCP bindings; obtain official trust for those rebound
hooks; perform ONE guarded restart of the identified local service using the
sealed 37-argument command. Run minimal non-model owner/capability/route/preservation
checks. No migration, scope renewal, reset, paid call, public deployment or extra
restart is included. On a post-start failure, stop and report; a recovery restart
needs separate approval. This document grants no activation authority.

## F. One founder browser exercise after approved activation

At approximately 625px width, check that all navigation links are visible and the
page has no sideways scroll; choose Speak to me, scroll while reading/listening to
the active section, then Type to me and continue in the same composer (explicitly
use its microphone only if desired). Mark genuinely finished work done, correct a
mistake with a reason, and refresh to verify one saved message plus retained
progress/correction. Repeat the scroll/control check at normal desktop width.
Do not count this proposal or the synthetic fixture as founder live acceptance.
