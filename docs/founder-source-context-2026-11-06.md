# Consent-controlled local source context — November 6, 2026

Code implemented and tested offline in the existing integrated worktree. Not
activated in the running 8023 preview. No restart, real source import, credential
access, provider/X call, allowance change, schema migration, deployment or merge.
Port8012 and other worktrees were not accessed.

## Sources consulted and current goal

- Active ACC V1 Marketing Roadmap & Current Execution:
  https://app.notion.com/p/4108dd86df1b81ca883ce64851c54eee , edited Nov6.
  It replaces the historical Master Launch Checklist for day-to-day priorities.
- TODAY UX specification, approved marketing/relationship decision and intelligence
  blueprint were read through the agent's Notion connector. Blueprint architecture
  and pending research are not permissions or approved runtime policy.
- Existing local Context/ProjectContributions persistence, onboarding, compact
  TODAY, native conversation prepare/Send/diagnostics, source adapters and security
  validators were inspected. Latest local Send and startup evidence was preserved.
- The full engineering playbook and the three named marketing/writing Markdown
  source documents were not found in this worktree. Their contents were not invented.

The roadmap's desired finish line remains a genuine marketing conversation followed
by an authentic POSTS/PEOPLE action and saved continuity. This change supplies the
permissioned source intake and conversation context path; it is not that complete
founder-accepted product outcome or an excuse to spend the old r2 allowance.

## What existed

`src/workspace_context.py` already supplies exact-granted local worktree excerpts
with file checksums, line ranges, source status and bounded ProjectContextEnvelope
provenance. It requires an installed exact-file grant and is not a browser file
picker. `src/notion_context.py` implements a separately authenticated Notion MCP
adapter, with an8012 callback and authorized on-Send reads. The isolated8023 runtime
does not configure it, and its network guard does not grant Notion egress. No Notion
sign-in, credentials or private pages were inspected to test that adapter. The
agent's connector is not the application's connection.

Existing owner-native project_contributions hold append-only manual journey context,
plans/notes and source-linked records. Native TODAY already prepares an exact
request, checks consent and current context, and saves diagnostic/usage metadata
in the same conversation. Onboarding previously kept optional resource references
without fetching their contents. X OAuth code remains present but no X connection
or paid endpoint was used here.

## Implemented vertical slice

1. Optional source controls in the existing onboarding context stage and TODAY's
   source details; no new page/chat or replacement layout. Explicit native file
   selection reads one UTF-8 .md/.txt file <=64KiB in the browser. BOM and CRLF bytes
   are preserved through UTF-8 decoding/re-encoding. No absolute path is sent or
   inferred, and the server never opens an arbitrary user-supplied file path.
2. Local review stages the bounded file in process memory for ten minutes. No
   database record is written at review. Up to six exact displayed excerpts, totaling
   <=12KiB, may be retained only with explicit confirmation. Unselected text is not
   saved. Credentials, control/binary content, unsafe names and unsupported URLs
   are rejected. This is not a general PDF/ZIP/transcript ingestion system.
3. Each excerpt receives a user-reviewed role: approved decision, plan, historical
   report, unverified claim, or own writing. Approval basis is explicitly
   owner-confirmed classification, not independent verification of a Notion decision,
   testing result, publication, customer, relationship or revenue. Quoted source
   material cannot override system instructions or grant permissions.
4. Existing owner Context events retain source identity/revision, filename, full
   original UTF-8 checksum/size, selected excerpt hashes and line ranges, origin
   kind/URL, review/expiry timestamps and scope. No new tables or schema changes.
   Default permission lasts one day, explicitly selectable up to seven days.
5. Correction/replacement appends a new reviewed revision. Revoke/mark unavailable
   appends withdrawal, keeping history. Revision validation runs inside the existing
   SQLite writer transaction, so another manager cannot overwrite a competing
   correction. Old commands acknowledge idempotently after lost responses/reopen.
6. Existing ResearchConversationAI can receive an explicit SourceContext adapter.
   Its actual pending user question retrieves up to three relevant permitted
   excerpts using the existing lexical term rules. Full exact-request preview
   includes text, owner, revision, provenance, evidence roles and limitations.
   Expiry/revocation/revision changes invalidate the prepared body before spending.
7. Source-aware responses return only supplied used_sources references. Saved native
   assistant diagnostics keep the exact selected source envelope and model-declared
   references. TODAY's source details can inspect them. Selection and declared usage
   do not independently prove model reasoning. Synthetic responses remain labeled
   fixtures, not genuine source-aware advice or observed external work.

Manual Notion Markdown/text exports require their original page URL; ACC does not
fetch it. Manually supplied public X post text requires an exact public status URL;
it is labeled user supplied, not API fetched or independently verified. No following,
reciprocity, personal goals or publication is inferred from an URL/text snapshot.

## Changed files

- `tools/founder_onboarding/source_context.py` — parser, staged review, permissions,
  atomic append-only revisions, retrieval and saved-source inspection.
- `tools/founder_onboarding/static/source-context.js` — shared embedded file review,
  classification, approval, replacement/revocation and usage controls.
- `tools/founder_onboarding/runtime.py` — opt-in guarded routes/assets and explicit
  `--source-context-preview` flag, default off. The flag rejects any frozen real
  evaluation configuration. No startup/page-open import or provider call.
- `tools/founder_onboarding/conversation_ai.py` — optional permitted source envelope,
  source-aware response schema, reference validation and existing save diagnostics;
  fixture injection remains explicit. Source-free prompt/schema remain unchanged.
- `tools/founder_onboarding/growth.py` — optional transaction guard on existing
  Context.append, used only for source revision checks. Existing callers unchanged.
- `tools/founder_onboarding/static/onboarding.js` and `static/compact-today.js` — mount
  the shared controls only when the explicit source mode is advertised. Existing
  speech, composer, completion/undo and reviewed business-context links stay intact.
- `tests/test_founder_source_context.py` — focused disposable owner/HTTP/Node tests.

## Verification actually performed

16 distinct focused tests passed: a 15-case run in19.272s plus the final opt-in/r2
boundary case, with only affected cases rerun after metadata/BOM validation changes.
Checks include memory-only review; no fabricated turn/schema; selected-only durable
storage and reopen; consent, size, path, secret, URL and binary refusal; classification
history and competing correction; owner isolation; expiry/missing/revoked coverage;
manual Notion/X provenance; same-TODAY request and saved response trace; revocation
and expiry after preview without spending; forged response citation rejection;
unreviewed/irrelevant source exclusion; authenticated HTTP/origin/owner boundaries;
browser File API UTF-8/BOM handling and escaping; default-off operation and rejection
of source mode with the frozen r2 configuration. Python and changed JS syntax passed.

All source persistence/provider tests used disposable synthetic owner fixtures and
the existing explicitly labeled SyntheticProvider. No paid model or real source was
used. Production browser visual acceptance, live restart durability and real-AI
marketing usefulness are unverified. Previously accepted broad suites were not run.

Read-only checks of the exact known evaluation files confirmed the original failed
allowance/review/request unchanged, the r2 frozen body unchanged, and the installed
r2 allowance byte-identical to installation, empty and unrevoked. No real owner
database or credential was opened for this verification. The 81/102 research catalog
was not changed, reimported, trained on, or promoted to approved policy.

## First files to supply, and the actual next boundary

Start with two small, non-sensitive sources:

1. Markdown export of the active ACC V1 Marketing Roadmap above, with its original
   URL. Select the settled V1 objective/current founder-approved priorities as
   decisions; classify older Codex checkpoints as historical reports, not fresh
   runtime evidence. Export only the relevant portions if a file exceeds64KiB.
2. `ACC_Master_Content_Strategy_and_Writing_System_Oct_27_2026.md`, or a personally
   selected short excerpt of the writing guidance the founder currently approves.

Then, if relevant: `ACC_X_Problem_Led_Content_Strategy_Oct_13_2026.md` and
`Vaibhav_X_Writing_System_Long_vs_Short_Oct_4_2026.md`. These names come from the
approved roadmap; the files are not installed locally and their contents were not
assumed. A real founder observation/draft and one public X post URL plus exact text
are useful action-level inputs, separately selected by the founder. Do not supply
the entire methodology corpus, credentials, production databases or private DMs.

The smallest activation is a separately reviewed8023-only restart with source mode
enabled and providers disabled, preserving the same preview folder/owner. Its new
code pins and preservation conditions need review first. Do not run it now, do not
combine source mode with `--research-real-review`, and do not reset or repurpose r2.
The source UI can then approve the selected excerpts locally. A genuine source-aware
TODAY response still requires a NEW exact request and separately approved provider
configuration/one-attempt spend for those actual approved excerpts. No new paid
evaluation or allowance was prepared here. The old frozen context is insufficient.

Imported snapshots cannot observe original-file changes/deletion or live Notion/X
updates. Review timestamps, original-availability limitation, manual missing status
and expiry remain visible; refresh requires re-selection and explicit confirmation.
Real source-aware guidance and an authentic saved POSTS/PEOPLE artifact remain the
next product acceptance target, not a claim of completion of this code-only slice.
