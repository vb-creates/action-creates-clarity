# Long Post implementation — October 26, 2026

Status: implemented and verified offline. Real-AI writing quality is NOT accepted or claimed. Newsletter implementation has not started.

Worktree: C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0
Branch: codex/acc-posts-phase4b-integration. Existing integration HEAD and all earlier uncommitted work retained. No staging, commit, merge, push or deployment.

## Product boundary and working flow

The existing [ACC product architecture](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300) and [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6) supplied the three-format product vision. Their older implementation statuses were not treated as instructions to repeat completed work. No checklist item was marked complete.

Your Writing Voice retains Short Posts / Long Post / Newsletter. Long Post now opens an existing saved Brain Dump through the same source catalog and permission controls. Its route is #posts/long/<conversation-id>. There is no manual source-entry form, copied conversation, proxy daily session or scan of another database.

1. Explicitly permit the saved conversation as writing content.
2. Select whole user messages or exact Unicode spans; optionally include separately approved reusable style preferences and per-request guidance.
3. Review the exact topic request and grant generation permission. Receive exactly three distinct supported topic angles or an honest insufficient-material result.
4. Choose one saved topic. Selection alone never drafts. Review and separately permit the exact drafting request.
5. Receive one substantial Long Post or an honest failure/insufficient result. Open it through the established #posts/draft/<id> editor.
6. Edit, save, reopen, duplicate and copy through the same revision-fenced editor. Long Post accepts up to 20,000 editable characters; the Short Post weighted-X 280 limit remains intact. Generated Long Posts are validated to 200–1,400 words and 18,000 characters. These are ACC generation bounds, not a claim about X account publishing eligibility.

Topic choices and their original requests persist and can be reopened without generation. Changing selected words, permission revision or guidance invalidates a topic's use for drafting until new topics are reviewed. Source revocation and opted-in profile changes are rechecked before reservation, provider admission, transmission and atomic output persistence.

## Additive storage and compatibility

New tables: long_post_batches, long_post_drafts, long_post_selections. Feature marker: posts_storage_features.long_posts = 1. PRAGMA user_version remains 9.

No existing table is rebuilt, reset or dropped. Existing conversation/daily draft format constraints remain unchanged. The common WritingStore facade additionally resolves Long Post records, so old URLs remain valid. No changes to BUILD processing, ingestion or the bundled daily processor's three-candidate contract.

Foreign keys retain real conversation/message identities and duplicate lineage. Triggers protect immutable source snapshots, chosen topic, generation contract, source selections and draft provenance. Cross-format ID namespace checks prevent ambiguous draft or batch lookup. Revision compare-and-swap applies to Long Post saves and duplicates.

Each source snapshot retains original conversation ID, selected message IDs, timestamps, ordering, input method, code-point offsets, exact selected words, full-message hash, authorization revision, approved style binding and topic evidence. Editing changes the saved draft, not its original candidate or attribution.

A populated disposable schema-9 fixture preserved ten legacy drafts byte-for-byte, BUILD records/checkpoints and consent revisions, existing source records and existing schema objects. The migration rollback test verified an injected failure leaves no partial Long Post schema and can be safely retried.

**The genuine Brain Dump evaluation database and existing founder previews were not opened, migrated, reset or restarted during this milestone.** Long Post activation in that existing running host remains a controlled same-database migration/restart step before a future genuine-source evaluation. No real conversations were copied into the synthetic preview.

## Offline versus real AI

The offline provider is deliberately scripted: topic labels come from three different selected passages; its draft is an assembly of authorized original words. It does not demonstrate semantic topic discovery, topic-focused synthesis, natural AI storytelling or personal voice quality. It reports insufficient material rather than inventing/padding. All outputs carry scripted/offline labels in the workspace, history and editor. They are never marked AI.

The real provider path uses the accepted Short Posts transport, fact/voice prompt principles, fixed HTTPS destination, exact-wire disclosure, request hashes, revocation fence, bounded response parsing and recorded usage. Short Posts retains its previous single-attempt policy; Long Post has separate persistent ledgers for its two stages.

| Boundary | Topics | Draft |
| --- | --- | --- |
| Model | gpt-6.1-sol | gpt-6.1-sol |
| Reasoning / tier | low / default | low / default |
| Provider attempts | 1 | 1 |
| Maximum output tokens, including reasoning | 1,200 | 4,000 |
| Serialized request byte ceiling | 15,904 | 15,904 |
| Conservative input-token allowance | 20,000 | 20,000 |
| Maximum estimated USD before tax | $0.112 | $0.140 |

Combined estimate: at most $0.252 under the inherited October 25 pricing assumptions, valid through November 1, 2026. This is a conservative estimate, not an independent provider USD billing cap. Expired policy, unsupported model or expanded limits fail closed. Failed/time-out attempts remain spent; no automatic retry/refund. No fallback excerpt is substituted for failed AI writing.

Only the displayed selected user words, selected-message metadata, derived/opted-in writing guidance and selected topic go into the request. Assistant turns, unselected words, conversation memory, broad daily history, BUILD and connected sources are excluded. Separate exact-request consent is required at both stages.

The existing launcher supports --format long. --describe is safe without database/key access; preparation remains disabled. Live activation still requires the separate founder approval, verified existing evaluation backup, exclusive evaluation port and interactive hidden credential mechanism already established for Short Posts. Neither credentials nor the live switch were used here. The runtime allowlist permits only the specified source database and its two explicit stage-ledger paths; unrelated databases, .env, journals, external calls and ingestion remain denied.

## Verification performed

58 distinct Python checks passed across the affected boundaries:

- New Long Post storage/service/migration tests: 16.
- New Long Post bounded evaluation/launcher/runtime tests: 10.
- Existing Short Posts evaluation transport tests affected by transport reuse: 19.
- Affected shared-database initialization/authorizer/host compatibility checks: 13.

Final new-feature run:
python -B tools/rehearsal_tests.py test_long_posts test_long_evaluation
Result: 26 passed. The 19 Short Posts gate checks passed in the preceding combined run; the 13 shared-database checks passed during the initial integration run. No unrelated full application suite or founder acceptance session was repeated.

36 focused JavaScript checks passed:

- Long Post controller: 8.
- Conversation source/actual-router integration: 8.
- Native Short Posts selection/consent compatibility: 8.
- Three-column workspace/history compatibility: 6.
- Selected common-editor checks: 6, including all four actual-router delayed-navigation/failure races, existing format counters and the new 20,000-character Long Post save/copy boundary.

Commands:
node --test tests/test_long_posts.js tests/test_conversation_posts.js tests/test_writing_workspace.js tests/test_native_writing.js
node --test --test-name-pattern="Long Post|actual router|format-specific" tests/test_posts.js

Tests use disposable records and fake providers/HTTPS. They cover missing content permission, assistant exclusion, exact selections, distinct supporting passages (including three topics supported by one message), opt-in style invalidation, topic choice, separate external consent, atomic request budgets, double-clicks, lost-response idempotency, stale revisions, revoked in-flight output, invalid/partial/wrong-model/over-limit responses, honest insufficiency, usage/provenance retention, save/duplicate/reopen/restart, migration integrity and rollback.

The synthetic browser check exercised actual permission controls, three-topic request, chosen-topic review, separately consented drafting and the real editor. It reopened the same Long Post after stopping/restarting only its newly created synthetic preview process with the same disposable database. This was agent verification of new Long Post behavior, not another founder acceptance request.

No real AI call, paid request, credential read, connected ingestion, genuine database access or production access occurred.

## Preview and evidence

Isolated synthetic preview: http://127.0.0.1:61202/#posts/long/synthetic-long-source
Current saved synthetic draft: #posts/draft/1eff955c-0fde-4052-908a-9e0380231f38
Disposable session: 5995cf40a71c4c389acb7412d874b0f3.
Resume without reset:
python -B tools/preview_long_posts.py --session 5995cf40a71c4c389acb7412d874b0f3 --port 61202

This is the genuine product UI with synthetic saved V2 fixture records, not founder writing or a separate temporary writing screen. The genuine-data host was left unchanged. No founder browser repetition is requested.

![Offline Long Post in the existing editor](posts-long-post-editor.png)

Ignored execution evidence: .test-tmp/long-posts-python-results.txt, long-posts-js-results.txt and long-posts-editor-results.txt.

## Files affected in this milestone

New source: src/writing_long.py, src/writing_long_evaluation.py, src/static/long-posts.js.
Storage/server bridges: src/db.py, src/posts.py, src/shared_writing.py, src/server.py.
UI bridges: src/static/app.js, src/static/index.html, src/static/posts.js, src/static/conversation-posts.js, src/static/short-posts.js.
Bounded transport/hosts: src/writing_evaluation.py, tools/evaluate_writing_ai.py, tools/shared_writing_runtime.py, tools/serve_shared_writing.py, tools/preview_writing_conversations.py.
New preview fixture/tool: tools/preview_long_posts.py, data-samples/long-post-brain-dump.json.
Tests: tests/test_long_posts.py, tests/test_long_evaluation.py, tests/test_long_posts.js, tests/test_posts.js, tests/test_conversation_posts.js, tests/test_writing_workspace.js.
Documentation: README.md, docs/posts-long-post-verification.md, docs/posts-long-post-editor.png.
Other pre-existing uncommitted implementation and documentation were preserved.

## Remaining gate and next action

There is no remaining known offline Long Post blocker. Source grounding checks guarantee exact evidence citations and reject duplicate passages/near-identical angles; they cannot prove that every generated assertion is entailed or that topics are meaningfully different in a human sense. Source fidelity, uncertainty, distinct topic quality and natural voice still require one separately approved genuine-source AI quality evaluation. The scripted result is not evidence for those qualities.

Recommended next action: authorize one bounded genuine-source Long Post quality evaluation (one topics call, then one separately consented chosen-topic draft call), including the controlled activation of this reviewed additive version on the backed-up existing evaluation host. Do not count that as an approved call now. Newsletter remains the following separate implementation milestone, with its three-day AND three-authorized-Brain-Dump eligibility contract preserved.

## Founder sequencing update — October 26

The founder has deferred Short Post and Long Post real-AI writing-quality evaluation until daily ACC use. The earlier recommended quality evaluation above is historical and is not the next action. Newsletter implementation and offline verification have proceeded under that explicit decision; see [the Newsletter report](posts-newsletter-verification.md). Paid calls remain disabled. The next significant launch-checklist capability is LEARN. No additional founder browser acceptance or writing-quality evaluation is requested.

## October 27 integrated-owner continuation

The existing services were reused to complete guarded four-owner format routing and honest owner-specific storage states. See [integration report](acc-writing-formats-owner-integration.md). This continuation is code-only/offline-verified; genuine format storage activation and real AI quality remain separate and unapproved.
