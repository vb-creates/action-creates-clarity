# LEARN — useful answer first (October 28, 2026)

Status: code implemented and focused offline verification passed. Genuine usefulness is BLOCKED on separately approved provider/receipt activation. Founder verdict for the preceding form-first experience remains NOT VALUABLE. No paid calls or new founder acceptance are claimed.

Requirements reviewed read-only in Notion:
- [ACC Product Architecture / founder correction](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300)
- [ACC Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6)

## Product change

The normal LEARN entry has one natural-question field and Ask ACC. Clicking Ask explicitly saves that question locally; direct questions require no separate source-review form or three-field intake. Private Brain Dump/project reuse remains optional, showing actual user-message words/IDs/order/timestamps, exact selection review and separate local source permission. No assistant statements or unrelated owner records are silently reused.

The answer view puts the knowledge gap, explanation, attributable resources, applications, uncertainty and practical next action before optional management. Valuable / Not valuable is available only for a completed answer, never merely a saved question. Feedback does not create preferences, projects or external actions. Existing original questions, previously entered knowledge/next steps, corrections, notes and source permissions remain accessible through optional privacy/history management. An existing saved activity can request help directly without retyping it. A follow-up retains up to two explicitly labelled prior AI answers from that same activity; unrelated notes/history/owner content are excluded.

No generation occurs on GET, mount, refresh or reopen. When live access is disabled, the app explicitly says no answer was produced. The new frontend detects the currently running older backend and shows an activation boundary rather than a nonworking Ask button or another false answer. The new backend/adapter is not active in the genuine running process yet. Do not confuse this boundary with delivering learning value.

## Real processing path, deliberately unarmed

`src/learn_ai.py` assembles one fixed OpenAI Responses request with hosted `web_search`, an explicit model snapshot, store:false, a byte ceiling, max_output_tokens and max_tool_calls:1. It reuses the existing fsynced, cross-process-locked allowance ledger and single-POST/no-retry transport. No .env or credentials are loaded at import, preparation or startup. The separately selected private key file is read only inside an approved exact-request send fence.

The parser requires completed search/model output, valid bounded JSON, recorded token counts and actual API url_citation metadata. Model-invented resource URLs are rejected; citations are rendered as clickable attributable sources. Claims are labelled sourced/general knowledge/inference/unknown. Search citations are NOT independent verification of every assertion, real research has NOT been called, account/model access has NOT been checked, and model hallucination/insufficient search coverage remain risks. A malformed/refused/incomplete answer is a failure, not an offline replacement. There is no claimed verified revenue.

`src/learn_value.py` binds the exact transmitted question, selected words, prior same-activity AI output, owner, authorization/activity revisions, payload hash and allowance terms. It checks freshness before reservation, holds a narrow source-write fence at transmission, and checks again before saving. Revocation, corrections and changed source snapshots prevent stale transmission/saving. Failures/crashes retain a pending/failure receipt and never retry automatically. Concurrent duplicate requests cannot dispatch twice. Usage and request-count reservations survive new adapter instances. Metadata-only usage receipts contain no question/source text.

## Existing storage only

No SQL schema definitions, tables, triggers, feature versions or genuine scopes were changed. The activated research-run table accepts only offline/mock labels; it was not stretched to mislabel real results. Versioned `learn_request_v1`, `learn_answer_v1` and `learn_feedback_v1` payloads use existing append-only note events, plus existing activity revision updates. Their payloads explicitly identify provider/model, selected-message provenance, request hashes and usage. Older readers still retain them as notes; the new reader presents structured answers. History is never overwritten. The current learn_context_write permission suffices; no other scope is enabled.

## Files in this correction

New: src/learn_ai.py, src/learn_value.py, tests/test_learn_value.py, tests/test_learn_value.js, this report.
Updated: src/contextual_learn.py, src/learn_context_http.py, src/owner_routes.py, src/static/contextual-learn.js, tools/private_acc.py.
Existing unfinished work, including the previous navigation correction, is preserved.

## Verification

- New Python module: 13 tests passed, using only synthetic temporary databases and mocked transport. Covers one-action direct questions, disabled providers, exact private provenance, no assistant reuse, feedback, follow-ups, schema-v9 stability, append-only history, reopen, actual four-owner HTTP routing, no-scope/cross-owner denial, revocation before send and during delayed output, source corrections, concurrent duplicate/allowance reservations, durable attempt limits, invalid citations/models and interrupted requests.
- New JavaScript module: 10 tests passed. Covers one-field entry, no automatic generation, private review/withdrawn selection, per-transmission consent, result/feedback display, pending-failure input preservation, already-saved question visibility after preparation failure, saved-answer reopening, HTML/URL escaping, unavailable backend and stale/unauthorized owner mounts.
- Only two directly affected earlier Python compatibility checks were rerun: original question/corrections/notes persistence and existing owner-routed research/history isolation. Both passed. No broad suite or founder exercise was repeated.
- Changed Python AST / JavaScript syntax and tracked-file whitespace checks passed.
- Current genuine server remains PID 33188, port 8012. No restart, private DB query/modification, receipt change, credential read, provider call, ingestion, commit, merge, deployment or paused-worktree edit was performed. The founder's saved activity was not opened or changed during implementation.

## One proposed activation approval (NOT performed)

Authorize one bounded LEARN-only activation in the existing four-owner app:

1. Revalidate the existing receipt/source identities, schema and verified backups through the established guarded startup procedure. Repin only the reviewed common code in all four receipts and the ownership bundle; preserve all paths, scopes, backup references and schema v9. No migrations or source-record writes. Stop on drift; no repairs/restoration.
2. Arm a separate native-later-only LEARN allowance and metadata ledger, expiring within 24 hours: at most four attempts total; gpt-4.1-mini-2025-04-14; 40,000 serialized request bytes; 2,400 output tokens; one hosted web-search call per attempt; no retries or automatic renewal. Keep native Brain Dump AI, POSTS providers, external ingestion and cross-owner BUILD disabled.
3. Use only a founder-designated private OpenAI project API-key file (proposed C:/Users/Vaibhav/Documents/ACC-Private/credentials/openai-learn-key.txt), supplied locally. Never search .env, print the key, create an API key, or inspect it during preparation. If unavailable, stop. The key is read only after in-app approval of the exact transmission.
4. Transmit only the displayed question, previously user-entered knowledge/next step for that activity, explicitly selected user-message text/IDs/order/timestamps, their source identity/hash, and up to two displayed prior AI answers from the same activity, plus fixed LEARN instructions. Derived search queries may reach OpenAI/search infrastructure. No other conversations, private notes, memory, POSTS, unrelated BUILD or owner records. store:false is NOT a zero-retention promise; provider abuse-monitoring retention may apply.
5. Perform one guarded localhost-only restart on port 8012, without legacy run.py, migrations, recovery, credential loading at startup or ingestion. Verify the new routes/boundaries automatically. Sending each actual question still requires explicit in-app approval; this is permission to enable a bounded capability, not to send content autonomously.

This request combines the required code-pin refresh/restart and precise provider allowance; neither has been performed. Activation CLI flags are --learn-ai-policy, --approve-learn-ai and the explicit one-time --initialize-learn-ai-ledger. No flags means no LEARN provider.

## Cost and availability — checked against official documentation October 28

[Model pricing](https://developers.openai.com/api/docs/models/gpt-4.1-mini): $0.40/M input, $0.10/M cached input, $1.60/M output. [Web-search pricing](https://developers.openai.com/api/docs/pricing): $0.01/tool call plus an 8,000-input-token search block for this model. Conservative calculation uses all input uncached, serialized bytes as the token upper-bound estimate plus 4,096 framing tokens:

((40,000 + 4,096 + 8,000) * $0.40 + 2,400 * $1.60) / 1,000,000 + $0.01 = $0.0346784 per attempt; rounded up to $0.034679. Four attempts reserve at most $0.138716 estimated before tax. Proposed internal estimate threshold: $0.20, leaving substantial headroom under the founder's $1.50 before-tax budget.

The enforceable limits are attempt count, expiry, serialized bytes, output-token parameter and tool-call parameter. The dollar figure is a conservative estimate, NOT a guaranteed provider billing cap. Account-level billing/settings and provider-reported usage remain separate. No paid availability probe or account inspection was made. This short-lived model is [deprecated with shutdown scheduled January 14, 2027](https://developers.openai.com/api/docs/deprecations); it remains documented for Responses web search now. The allowance expires within 24 hours and reviewed prices expire November 4; never substitute a model or renew without a fresh decision.

[Responses limits](https://developers.openai.com/api/reference/cli/resources/responses/methods/create), [web-search citations](https://developers.openai.com/api/docs/guides/tools-web-search), [provider data controls](https://developers.openai.com/api/docs/guides/your-data).

## Connected-product next blocker

First remove the above exact LEARN live-capability gate and obtain usefulness through ordinary real activity, not another fictional demonstration. After LEARN is genuinely useful, the next connected boundary is carrying a selected finding/context into BUILD: original BUILD history is read-only and project mutations/continuation are not authorized in this owner routing. That requires a separate bounded destination contract/scope decision. Genuine POSTS AI, PEOPLE and cross-time memory also remain unfinished; none was dropped or started as a competing workstream here.
