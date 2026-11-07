# One-source Short Posts writing acceptance â€” preparation

October 22, 2026. Preparation only; not writing-quality acceptance.

The corrected application UI, generator, schema and existing ten-draft mock preview are unchanged.
`tools/prepare_writing_acceptance.py` starts a separate loopback-only environment with a new marked,
disposable SQLite database. It copies no old records and seeds no synthetic source or posts.
Restart it with the printed `--session` value; missing or mismatched existing data fails without reset.
The separate /writing-source page saves only the founder-entered local daily-session record, then
opens the existing Your Writing Voice source-selection workspace. It never calls bundled processing.
All generation mutations are refused, all provider functions denied, external sockets/DNS blocked,
dotenv skipped and startup/project-open/connected ingestion disabled by the existing offline guard.
There is deliberately no live/enable switch in this preparation launcher.

## Verified adapter readiness

The existing writing service accepts an exact selected span from local daily-session raw thoughts
or a user clarification. Brain Dump V2 is not required and is not connected. The real adapter posts
to https://api.openai.com/v1/responses using model gpt-5.6-terra, reasoning effort low, structured
JSON output, store=false, max_output_tokens=2400 and a 60-second timeout. No tools, history,
retrieval, automatic retry or excerpt substitution are supplied. Accepted outputs become 3â€“5
independent existing-editor drafts, with selected quotes, guidance and model/prompt provenance.
Permission must be true for that source/guidance. Insufficient material or failed validation produces
no replacement drafts. Structural validation does not prove semantic grounding or quality.

## Proposed paid boundary â€” NOT enabled or enforced by this preparation launcher

After separate explicit founder approval, prepare a narrowly gated evaluation transport, rather than
starting ordinary run.py or enabling the mock preview globally:
- Exactly one attempted generation POST to the fixed HTTPS Responses endpoint, one selected source,
  one batch, no automatic retries, no tools or other provider calls. A durable one-call reservation
  must prevent a second attempt even after a timeout, refresh, second request ID or process restart.
- Pin OPENAI_MODEL=gpt-5.6-terra and supply OPENAI_API_KEY securely to that evaluation process only,
  never in a URL, command argument, report, source file or browser. Skip .env and all credential scans.
  ACC_AI_MODE must be enabled only for this writing operation; other providers remain denied.
  A funded API project with model access is required; credentials/access have NOT been checked.
- Before any transmission, admit only a complete serialized request of at most 20,000 UTF-8 bytes
  (including fixed prompt, selected quote, optional guidance and output schema). Larger payloads
  are refused locally. Existing source/guidance character limits still apply. This byte guard is a
  proposed evaluation admission guard, not an existing application limit.
- Budget conservatively for 25,000 input tokens, including a framing/schema allowance, and the
  existing 2,400 total output-token ceiling. At standard uncached rates of $2/M input and $12/M
  output: $0.0788. Even at $2.50/M cache-write input: $0.0913. Proposed maximum estimated API spend:
  US $0.10 before taxes/FX. This is a conservative estimate, not a provider billing hard cap; confirm
  the exact admitted payload estimate and prices before arming. No additional token-count API call.
- A timeout, refusal, invalid output, insufficient material or output-token exhaustion ends this
  one-call evaluation. A further paid attempt requires new explicit approval. Do not quietly increase
  output tokens or retry until three posts appear.
- Capture nonsecret provider response model/request/usage evidence for the acceptance record.
  Current batch storage records the configured model; it does not persist provider response ID,
  resolved model or usage. This operational evidence gap must be addressed in the evaluation
  transport, without redesigning the existing draft schema.
- Preserve all entry records/drafts in this separate database. Keep the original mock environment
  and all other worktrees untouched. No publication or integration commit.

Official model/pricing: https://developers.openai.com/api/docs/models/gpt-5.6-terra
Official output-token scope: https://developers.openai.com/api/docs/guides/token-counting

## Founder flow

1. Open the printed /writing-source URL. Enter one authentic experience in your own words.
   Save locally; this does not grant external transmission permission.
2. In Your Writing Voice, choose the exact words, review optional guidance, and leave permission
   unchecked while reviewing. Generation remains disabled in this preparation environment.
3. After separate paid-test approval and safe arming of this same marked evaluation database,
   revisit the selected source, review the words/guidance and explicitly check the writing consent.
4. Generate once. Review each of 3â€“5 posts against its quote: no invented facts, different supported
   ideas, recognizably your vocabulary/rhythm and no generic hooks. An honest insufficient result
   is acceptable evidence; no forced quota.
5. Open each existing editor as needed, edit/save/reopen and inspect provenance. No broad durability
   suite needs repeating. Founder must assess whether any draft is worth publishing.

Next product milestones remain Long Post (supported angles, selected topic, substantial draft), then
Newsletter (three-day cycle AND at least three authorized eligible Brain Dumps, three topic choices,
one substantive issue). Neither feature is implemented or cancelled by this preparation.

## Actual preparation evidence

- Preparation URL: http://127.0.0.1:62686/writing-source (loopback PID 30872).
- Resume token: 4da9899f7247459786dd375401c951d1. Existing data is required on resume.
- Original mock preview remains at http://127.0.0.1:64779/#posts (PID 24892).
- Two new tests passed: python -B tools/rehearsal_tests.py test_writing_acceptance_preparation.
- Source-entry JavaScript node --check passed; browser shows the empty local-entry page and disabled-generation notice.
- Both previews returned HTTP 200. Original ten drafts and all logical records retained the prior hash;
  all six protected backend/guard files retained their hashes. New database is empty, schema 9,
  foreign keys valid, no connected sources. No existing application files were edited.
- git diff --check and new-file whitespace checks passed. Accepted durability suites were not repeated.

Readiness: local source preparation is ready. Paid generation is blocked intentionally: the one-call
transport/admission/usage-evidence guard is still proposed, secure provider configuration is unverified,
and explicit paid-test approval plus selected-source consent are required. No provider was called.
