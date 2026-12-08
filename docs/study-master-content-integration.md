# Study → Use Pattern · Master Content contract review

The [V4.1 canonical writer instructions](study-master-content-contract-v4.1.md) contain the Master Content Creation Prompt with clarified rules for preserving the selected creator’s idea and pattern. ACC computes the contract digest from UTF-8 bytes after normalizing line endings to LF. Transport and envelope versions remain `notion_write_v1` and `v:3`.

Register `acc.study.writer.v4.1` using SHA-256 `10ff5f258fe0d71452b18821758afcb036d6a462356e399fc6ece858915e3e07` for the 13,472 canonical UTF-8 bytes before switching new requests to it. Keep the [original V4 instructions](study-master-content-contract.md) registered as `acc.study.writer.v4`, SHA-256 `4ba038e44275b928dc8cea07b6b63fcd6c8aac975eb4f2bd2dd1cdb93b426b98` (12,245 bytes). Apply only the contract selected by the request and validate earlier requests against their saved contract IDs.

## Request and evidence

Use the existing [private Notion protocol](private-notion-write.md) for pointer authentication, page identifiers, digest verification, UUID deduplication, result fences and completion marker. The pointer remains unchanged. On its referenced page, the writer sees these groups.

| Fields | Required shape and responsibility |
|---|---|
| `kind`, `transport`, `v`, `request_id` | Existing private envelope, matched against the pointer. |
| `writer_contract` | Exact `{id,sha256,instructions}`. Reject before generation if the ID is unregistered or the normalized canonical instructions fail the digest check. Do not append the old V3.3 instructions. |
| `creator`, `post_id`, `creator_link`, `creator_text`, `sequence?`, `media?`, `media_basis?` | Existing verified creator selection. Respect exact scope, inspected evidence and ordered members. |
| `format`, `controls`, `again`, `instructions` | Existing format, source permissions and format overrides, regeneration and founder request settings. `instructions` contains the user request and the output shape. |
| `theme`, `topic`, `theme_source`, `knowledge_selection` | Echo the supplied anchor and origin in the response. The selection contains `{topic,theme_source,sent,excerpted}`. The full selection report stays in ACC. |
| `structure`, `observations`, `missing_evidence` | Any already verified craft analysis and its limits. The selected original is the authority on which techniques it actually uses. |
| `founder_sources`, `notion_sources`, `posts` | Existing authorized evidence shapes and source IDs. Long documents can supply multiple passages. `[Separate excerpt]` indicates a gap in the same original source. No inference about omitted material is authorized. |
| `guidance` | Dedicated `brand_strategy`, `content_strategy`, `founder_voice`, and `writing_system` slots. Each contains `{id,title,url,text,excerpt}`. ACC also sends `unavailable:[]` and stops before dispatch if a required slot is missing. These slots guide the draft and never authorize a claim. |
| `writing_learning`, `recent_subjects`, `previous_edit?` | Existing [editorial learning](writing-learning.md), subject history, and an authorized saved correction. V4 includes actual founder reasons and authorized before/after comparisons when relevant. A review decision without either stays in history and carries no editorial instruction. The learning object may have empty arrays. Keep audience data separate from editorial feedback. |

`feedback_scope` belongs to a `review:<id>` decision with an `approved` or `rejected` signal. The paired `edit:<id>` entry carries the before/after excerpts without a `feedback_scope` field. The scope still governs local selection of both parts of the comparison.

The legacy `voice` field is present as an empty string. V4 omits the old `founder_voice`, `method_reference`, and `project_context` request fields. Use `guidance` for voice, craft and strategy. The private brief has a hard ACC ceiling of 51,000 UTF-8 bytes. The evidence allowance is 16,000 bytes in V4 and 14,500 in V4.1 to make room for the revised instructions and preserve editorial feedback. A selected Idea Bank entry stays pinned as evidence in V4.1. The creator supplies the search direction unless the founder enters a new subject. ACC budgets actual founder feedback ahead of optional recent-subject history. When no relevant authorized feedback exists, the editorial list is empty.

## Response and validation

Use the [V3.3 result envelope](business-buddy-writing-corrections.md#v33-creator-idea-and-source-fit) and retain these negotiated checks.

- Return `v:3`, the exact `request_id`, ISO `generated_at`, `status:"ok"`, `controls_version:1`, the matching `draft_format` and the finished copy. The copy is `sample` for text and structured formats. Text cards instead use `output_format:"image_post"`, `image_kind:"text_card"`, `caption`, `card_headline`, `card_body` and the existing optional card fields. Omit `sample` for cards.
- Threads use ordered numbered posts separated by blank lines. Articles use the four ordered `##` sections Title options, Central argument, Article body, Cover concept, with at least two title options and a developed `###` section in the body. Video scripts use the ordered `##` sections Hook, Spoken script, Shot list, Suggested visuals, Accompanying post.
- Preserve `pattern`, `creator_idea`, `source_fit`, `sources`, `refs`, `claims`, `moves`, `dropped`, `context`, `insight` and `editorial` with the registered field types. Reject unauthenticated sources or invented quotation evidence. Keep the ordered scope echo. A short post makes one point concisely. A long post develops the reasoning or implications. Respect known limits of the selected publishing format and account. V4 applies no universal short-post character cap, and ACC leaves final platform acceptance to the platform. The published piece must be understandable on its own.
- For V4.1, keep the central idea unless the founder explicitly changes it. When `controls.source_format` is absent or equals `format`, require nonempty `moves` and omit `editorial.pattern.override`. When the founder changes the output format, adapt the creator’s moves where they fit. An empty move list then requires the existing override explanation. Match every move to its application and the actual draft. This check verifies the presence of evidence for applying the pattern. The editorial review and founder still judge the quality of that application.
- Return a validated matching `learning_review` when learning is negotiated. The review supports the founder's editorial evaluation. It does not certify literary quality.
- A completed editorial rejection is `{v:3,request_id,generated_at,status:"rejected",error:{code,detail}}`. On `no_fitting_source`, use `detail` for a concrete question or clarification. ACC displays it and does not create a successful sample. Use the same result page and final completion marker. Pending, retry, existing edit preservation, and older result recovery keep their current request identity semantics.

## Offline setup

V4 is off by default. After receiver verification and founder approval, set `STUDY_WRITE_MASTER_CONTENT=1` in the local installation. Keep `STUDY_WRITE_V=3`, `STUDY_WRITE_CONTROLS=1`, `STUDY_WRITE_EDITORIAL=1`, `STUDY_WRITE_ACC_CONTRACT=1` and `STUDY_WRITE_NOTION=1`. Use the existing private Notion transport. To revert the local selection, unset `STUDY_WRITE_MASTER_CONTENT` and restart ACC. Saved requests continue to use the contract recorded in their receipts.

V4.2 stays off until `STUDY_WRITE_V42=1`. With that flag, and the V4 flags above still set, Study writes and My winners → New angle use `acc.study.writer.v4.2` (`docs/study-master-content-contract-v4.2.md`, 17,232 bytes, sha256 `376c7e7751e585b1cc1cd1250b694b4912330c62db8d8a6b5529fb09b3de5d19`). Restart ACC after changing the flag. Unset `STUDY_WRITE_V42` and restart to return to V4.1. The local BGE-small directory is still required for real retrieval.

`ACC_STUDY_EMBEDDINGS_DIR` points to a pre-provisioned local directory with the audited BGE-small model and its Transformers runtime. The worker verifies the audited ONNX hash and disables remote model loading. It receives only the authorized query and passages via standard input. Its SQLite sidecar is local to the selected ACC database path and stores vectors and content fingerprints. Vector sidecars and private replay reports are sensitive derived data and stay out of Git. The application can always open existing drafts with the new flag off.

## Business Buddy compatibility gate

Exercise the actual deployed Notion read and fence-reassembly path with the provided fictional 51,000-byte UTF-8 brief. Run it in a read-and-validate harness with writing and model invocation disabled. A source file size or a separate reader's success is insufficient. Confirm the receiver's reassembled byte count, SHA-256 and final fixture sentinel before parsing. Check valid JSON and the exact registered writer contract ID and hash after parsing. Verify that a shortened fixture or a wrong digest fails before generation. If Business Buddy cannot exercise the same reader without generation, report that limitation and leave V4 disabled. Do not submit the fixture through the live writing webhook.
