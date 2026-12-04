# Article workflow contract

ACC prepares one article project per sitting and sends it to Business Buddy only when Vaibhav asks. This document is the handler contract. Synthetic examples live in `tests/fixtures/article/`. Do not copy private founder material into fixtures, logs, or replies.

The live path stays off until `ARTICLE_WORKFLOW=1`. With the flag unset, ACC stores the project and does not call Notion or the webhook.

## Transport

Reuse the authenticated webhook and the private Notion delivery in [private-notion-write.md](private-notion-write.md). The webhook body is the existing pointer plus `purpose`. `kind` stays `write_sample` and `transport` stays `notion_write_v1` so the current receiver can see the pointer. Branch on `purpose` before any study-draft handler. If `purpose` is one of the eight jobs below, do not run the v3 study writer. An unknown `purpose` fails closed: write a rejection to the result page, do not generate. `post_rewrite` is new. Until this branch is deployed, that purpose fails closed and ACC shows the rejection. It does not fall through to a study draft.

```json
{
  "kind": "write_sample",
  "transport": "notion_write_v1",
  "purpose": "interview_questions",
  "request_id": "00000000-0000-4000-8000-000000000103",
  "brief_page_id": "00000000-0000-4000-8000-000000000201",
  "result_page_id": "00000000-0000-4000-8000-000000000202",
  "brief_bytes": 4200,
  "brief_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

`request_id`, `brief_page_id` and `result_page_id` are UUIDs. `brief_bytes` is the UTF-8 length of the brief JSON. `brief_sha256` is the hex SHA-256 of those exact bytes. Idempotency key is `request_id`. A repeated pointer for the same id must acknowledge the existing job and must not generate again. A different page id or digest for the same id is a rejection. ACC does not resend an id. A later try is a new id. "Check for a response" only reads the result page.

The brief is one JSON document in the brief page's JSON code blocks, concatenated with no added characters, same rules as private Notion Write. Verify the bytes and digest before generation. The result page uses the same fenced JSON plus a final paragraph `ACC COMPLETE <request_id>`. No other Markdown. Absence of the marker means still pending. Do not send the brief or the result to GitHub, chat, or logs.

ACC will not start a second article job while one is open, and it will not start a Study write while an article job is open. There are no automatic retries and no background generation.

## What ACC measured about latency

| Step | Where | Bound |
| --- | --- | --- |
| Notion call timeout | `lib/notion-write.ts` | 15s each, up to two extra tries on HTTP 429 when `retry-after` is 0–10s |
| Brief write before the webhook | `prepareNotionWrite` | parent read, two page creates, then one PATCH per JSON block. A block holds 32 spans of 1,800 characters |
| Webhook acknowledgement | `ARTICLE_ACK_TIMEOUT_MS` | 15s, same as the existing writer POST |
| Poll | `ARTICLE_POLL_MS` | 12s, the same `SAMPLE_POLL_MS` as Study |
| Article timeout | `ARTICLE_RESPONSE_TIMEOUT_MS` | 8 minutes from `sent_at` with an empty result page |

The time from webhook acceptance to the Buddy run starting is not in this repository. Buddy's own note, not re-measured here: claim to generated about 65–85s, generated to delivered about 11–14s, on briefs around 170KB. A normal article turn is therefore minutes. The Study "slow" line at 3 minutes is the wrong clock for this workflow, which is why article jobs wait 8 minutes and then say timed out.

No response is `timed_out`. ACC shows `usage_limit` only when the result's `error.code` is exactly `usage_limit`. A mention of usage in `detail` under any other code stays `rejected`.

## Brief limits

Interview briefs target 48,000 bytes. Topic discovery, synthesis, drafts and revisions target 160,000. The hard stop is 180,000 bytes. ACC first fits the brief the way it did before resonant posts, explored arguments, audience feedback and a source post existed: it may drop optional knowledge, then published excerpts, then compact writing-learning. That fitted knowledge list is reserved. The new sections are added after it and are trimmed first if the brief is still over the target. Knowledge is not dropped again to make room for them. Every such trim is recorded in `trims` as `{ section, kept, dropped }`. An empty `trims` array means nothing extra was removed. ACC never truncates founder answers, the topic, or the custom instruction. If the session alone exceeds 180,000 bytes, ACC does not send.

`writing_learning`, when it fits, is the existing v1 object from [writing-learning.md](writing-learning.md). It is evidence about craft. It is not a belief and it does not authorize a personal claim. When that object does not fit the brief budget, ACC sends this compact form instead. It keeps the same ids and signals and drops the passages. Treat `compact: true` as that shorter v1 object, not as a different contract.

```json
{"v":1,"compact":true,"editorial":[{"id":"edit:1","signal":"shortened"}],"arguments":[{"id":"draft:abc","state":"explored"}]}
```

Every brief has:

| Field | Rule |
| --- | --- |
| `v` | `1` |
| `job` | The `purpose` |
| `request_id` | The pointer UUID |
| `transport` | `notion_write_v1` |
| `project_id` | Integer id of the article project |
| `pillars` | `building yourself`, `building your audience`, `building your business` |
| `guidance` | Do not promote ACC unless his answers do. Do not treat AI text as his belief. Do not repeat a published argument. Do not repeat an answered question |
| `topic`, `topic_why` | His chosen topic. `topic_why` may be the suggestion he picked |
| `compass` | `reader`, `struggle`, `voice`, each clipped |
| `session` | Ordered turns. Founder answers are exact, including whitespace. An answer may include `cite` (`answer:<project id>:<turn id>`). A question may include `skipped` |
| `notes` | His scratch notes, exact. Not an answer |
| `custom_instruction` | Exact text, may be empty |
| `count` | How many items to return for this job |
| `knowledge` | Small scored selection: `id`, `label`, `role`, `url`, `text`. Not the whole knowledge base |
| `published` | `{id, excerpt}` of posts already published, so the argument is not repeated. `id` is `post:<digits>` |
| `education_active` | Active educational project for interviews and explicitly project-led topic suggestions. Broad discovery sends `null`. The card has title, reader, reader problem, transformation, asset, areas, gaps, article count, explored arguments and audience feedback |
| `education_for_article` | `{id, title}` when this article is associated. Broad discovery sends `null` |
| `education_note` | Interview guidance is unchanged. Included for topic suggestions only when project mode was explicitly requested |
| `interests` | On `topic_suggestions` only. Neighbourhoods he chose. Do not invent one |
| `resonant_posts` | On `topic_suggestions` only. Up to eight of his own posts: above usual reach, or marked worthwhile. `reach` is impressions. `reach_ratio` compares impressions per hour at capture with the median of posts captured at 24 hours or older. It is null when the post was under 24 hours old at capture, unmeasured, or the age-checked median has fewer than five posts. A missing capture time is not invented and the post is not ranked. This is not a subscriber count and it does not attribute signups |
| `trims` | Sections removed or shortened so the new material would not displace the reserved knowledge. `kept` and `dropped` are item counts, or characters for `source_post` and `guidance_note` |
| `explored_arguments` | On `topic_suggestions` and `post_rewrite`. Article topics, stored central arguments and earlier rewrite angles. Do not suggest or rewrite the same argument |
| `audience_feedback` | On `topic_suggestions` only. Feedback he recorded on articles. It may be empty |
| `discovery` | Versioned, local evidence for `topic_suggestions` only. See below |
| `source_post` | Present when the article was started from one of his posts, and always on `post_rewrite`. `id` is `post:<digits>`. `reach` is impressions. Develop the idea. Do not paraphrase the post |

Cite only ids present in `knowledge`, `published`, or `session[].cite`. Founder answers, journals, ideas and approved arguments can support his experience. A Notion page supports `claim` only when `role` is documented founder experience. A pasted note (`note:<integer>`) is external knowledge unless its role is documented founder experience. It follows the same rule as a non-founder Notion page: `use` cannot be `claim`, and a claim that cites it must use type `framing`. External knowledge and writing guidance are `background`, `context`, `voice`, `structure` or `insight`. A `fact` or any other non-framing claim on those sources is rejected.

`origin_url` is allowed only on a `notion:` ref. It is a plain `https` URL with empty username, password and port. The exact string must occur in that page's `text` as its own URL token, same rule as [study-write-controls.md](study-write-controls.md). `url` on that ref stays the Notion page URL. Do not use an `x:` ref on these jobs. A founder post uses `post:<id>` and `url` `https://x.com/VaibhavCreates/status/<id>`.

## Result envelope

Success:

```json
{"v":1,"job":"<purpose>","request_id":"<same uuid>","status":"ok","generated_at":"2026-11-29T04:00:00.000Z"}
```

Rejection, and nothing else:

```json
{"v":1,"job":"<purpose>","request_id":"<same uuid>","status":"rejected","generated_at":"2026-11-29T04:00:00.000Z","error":{"code":"usage_limit","detail":"no Grok Bot usage available"}}
```

`generated_at` is ISO-8601. `error.code` and `error.detail` are non-empty strings. `detail` is at most 500 characters. ACC rejects a longer detail. It does not shorten one. The whole result JSON, counted as UTF-8 bytes, must be at most 120,000. ACC rejects a larger body before it reads the fields. A body under the 60,000-character cap can still exceed 120,000 bytes when characters take more than one byte (`é` is two) or when the rest of the JSON is included. Any top-level field besides `v`, `job`, `request_id`, `status`, `generated_at` and `error`, and any field inside `error` besides `code` and `detail`, is rejected. `usage_limit` is the only code ACC treats as a confirmed usage limit. Any other code, including a detail that mentions usage, is a normal rejection. Suggested codes: `invalid_brief`, `evidence_insufficient`, `unsupported`.

ACC also rejects a well-formed success that breaks the job rules below. The project, including the latest answer, stays. No automatic resend.

## Jobs

### `topic_suggestions`

`count` is 3, or 1 when `refine` is present. `refine` is `{title, note}`. `avoid_topics` and `avoid_arguments` include recent recommendations across article projects. `explored_arguments` and `published` identify work already explored or published. Suggest a genuinely different question, mechanism or conclusion. Refinement may intentionally develop the chosen argument.

#### Discovery brief v1

`discovery.version` is `1`. With `mode: "broad"`, consider all three pillars. Treat project gaps as optional signals and use no default project, creator subject or Journal requirement. With `mode: "project"`, develop the explicitly requested active project's reader transformation and gaps. If an older request has no `discovery`, keep the legacy path for that request.

- `trends` includes stored, non-example public evidence. `current: true` means both the original post and its cached snapshot are within seven days of assembly. Treat older rows as historical and give no current-trend claim without current evidence. Fields include `id`, `label`, `text`, `url`, `published_at`, `captured_at`, `current` and available `metrics`.
- `creator_posts` contains cached Study excerpts and recorded metrics, with the same date fields and the creator's `handle`. Observed reach is not a per-creator baseline or proof of market demand. These are examples for research.
- `audience_replies` contains substantive public replies matched to the founder's synced posts. Each row has `id`, `label`, `url`, `text`, `published_at`, `current`, and the parent `post_id`, `post_url` and `post_excerpt`. `audience_notes` are the founder's recorded article feedback. Separate direct observations, recurring patterns and hypotheses.
- `project_gaps` includes recorded gaps as `{id, label, text, url}`. On a deliberately project-led request, the selected project's direction is also in the existing education fields. `limitations` describes missing, partial or uncomparable signals. ACC reads existing caches and makes no additional discovery calls.
- `knowledge` rotates contextual excerpts from approved Notion roots and branches, Idea Bank, optional Journal entries and founder-approved records. `interests`, `published`, `resonant_posts` and strategy context are separate inputs. Interpret gaps, commercial potential and intellectual connections from the evidence, without inventing market demand, reader reactions or experiences.

#### Recommendation response

Keep the existing envelope and return exactly `count` topics. Each has a distinct `title` (max 200 characters) and `why` (one or two sentences on why to write now, max 500). For rich recommendations also return non-empty `central_idea`, `reader_change`, and `unique_perspective` (each max 500). Optionally add `basis` and up to six distinct `evidence_ids`. Use IDs from the supplied knowledge, published posts, founder answer citations, resonant posts or discovery signal arrays. Return IDs only. ACC builds links and excerpts from the original brief.

Use `demand_led` only with a current trend ID, `audience_led` with a supplied reply or feedback ID, `project_led` with a supplied project ID, or `knowledge_led` for an intellectual lead. A current trend is still an observation, with commercial demand needing stronger evidence. Omit the basis when unknown. An empty evidence list is allowed for a reasoned lead with no direct evidence. Legacy `{title, why}` topics remain readable with their actual level of detail. This contract extension applies only to topic suggestions.

Fictional response fragment for a one-topic refinement with the stated source ID in its brief.

```json
{"topics":[{"title":"A notebook that leaves a question open","why":"The supplied reading note describes a useful tension between completing a notebook and revisiting it.","central_idea":"An open question can make a notebook more useful than a complete summary.","reader_change":"Separate preserving a question from failing to finish a note.","unique_perspective":"Compare the two activities using the supplied reading note.","basis":"knowledge_led","evidence_ids":["note:12"]}]}
```

### `interview_questions`

ACC asks for five questions on the first request and on every later batch. `count` may be 1 to 8; ACC sends 5. Return at least 1 and at most `count` questions. Each `text` max 2,000 characters. Analyse every previous answer in `session`. Those answers are verbatim. Generate five new questions that deepen the thinking. Do not repeat a question already in `session`, and do not repeat inside the array. ACC treats two questions as the same when they match after trim, case folding, and removal of punctuation. `What changed?` and `what changed` are one question. Also follow `custom_instruction` when it is set, and the small `knowledge` selection. One run returns the whole batch. Do not ask ACC to call again for the rest. The owner answers at his own pace. There is no writer call between answers.

```json
{"questions":[{"text":"What did the three-line review change the next morning?"}]}
```

### `article_synthesis`

Stored separately from the answers. It must not rewrite them.

Required: `central_argument` (max 2,000), `reader_problem` (max 1,000), `title_options` (2–6, each max 200), `outline` (2–12 items, each max 400), `emerging_arguments`, `personal_examples`, `unresolved_questions`, `gaps` (each 0–12 items, max 400), `knowledge_used` (ids that appear in this brief, or empty; at most 24 ids, each at most 80 characters).

### `article_draft`

`title` max 200. `body` is the full article, max 60,000 characters. Optional `refs` and `claims` follow the citation rules. A bad ref or quotation rejects the delivery and leaves any saved draft untouched.

### `article_revision`

`current_body` is his chosen text. `revision_note` is his instruction. `section` is empty or one outline line. Return a full `body` for a new version, plus optional `note` of at most 500 characters, `refs` and `claims`. ACC rejects a longer note. It does not shorten one. Do not return a patch. ACC keeps his current text selected until he picks the new version.

### `supporting_content`

Sent only after he approves, and only with `approved_version_id` and the exact `approved_body`.

`script` is spoken, not a read-through of the article, 60–180 words (about 30–60 seconds). `cues` is 0–8 items of `{at, show}`, each max 300, naming which part of the article to put on screen. `x_caption` max 600. `posts` is 1 or 2 items of `{angle, text}`. Angles must differ. Each post max 500. Optional `refs` and `claims` cover the script, caption and posts together.

ACC does not record video and does not publish. He edits each piece and copies it. "I posted this" uses the existing sent-post row, which later matches a synced X post.

Optional `article_knowledge` may ride along. It does not replace the script or posts. When it is missing or not an object, ignore it. When present:

```json
{"central_argument":"","reader_problem":"","key_insights":[],"personal_experiences":[],"practical_implications":[]}
```

ACC stores those strings on the same article record as AI-proposed, and does not overwrite a founder-approved field. He can confirm them later. This is not a separate request.

### `project_synthesis`

He triggers this from the educational project. Do not run it because an article was approved, because a count of articles crossed 7 or 15, or on a timer. Those counts are only labels in ACC.

The brief has `education_id`, a compact `education` object (same fields as `education_active`, plus `active`), and `articles`: one object per associated article with a topic or approved text. Each article has `id`, `topic`, `status`, `central_argument`, `central_argument_source` (`founder_approved` or `ai_proposed`), `reader_problem`, `full_text` (shortened only if the brief would pass 160,000 bytes), `insights` (`text` and `source`), founder `experiences`, `feedback`, `publication_status` and `publication_url`.

Return this shape. Lists may be empty. Each of `recurring_themes`, `original_arguments`, `repeated_material`, `contradictions` and `missing_knowledge` has at most 12 items of at most 400 characters. `potential_assets` has at most 8 items of at most 400 characters. `related_articles` has at most 12 groups, and every id in `ids` must be an article `id` from this brief. ACC rejects any other id. `next_topics` has at most 6 items. `readiness.level` is `early`, `forming`, `ready_to_review` or `asset_possible`. `readiness.note` is required and at most 800 characters. Do not return a generated asset.

```json
{
  "recurring_themes": ["A short review beats a perfect plan."],
  "original_arguments": ["Three lines are enough to choose the next action."],
  "related_articles": [{"ids": [1, 2], "how": "Both are about stopping the rewrite."}],
  "repeated_material": [],
  "contradictions": [],
  "missing_knowledge": ["What the reader does on Monday."],
  "potential_assets": ["A one-page weekly review sheet."],
  "next_topics": [{"title": "The Monday line", "why": "The review still does not name the first action."}],
  "readiness": {"level": "forming", "note": "Two articles agree. It is early for a guide."}
}
```

### `post_rewrite`

He clicks **Rewrite from a different angle** on one of his own posts in Study. There is no schedule and no automatic publish. `project_id` is 0. `count` is 1. `source_post` is that post. `explored_arguments` lists arguments already used.

Return one post that keeps the underlying idea and changes the argument, example, perspective or structure. `angle` is the name of that change, at most 200 characters. `text` is the new post, at most 2,000 characters. Do not paraphrase, quote or lightly edit the original. Do not claim subscribers.

```json
{"post":{"angle":"A different example","text":"The first useful review names Monday's action before the plan gets longer."}}
```

ACC rejects a result whose wording matches the original at or above 0.72 on its existing word-overlap check, or that contains the original. The rejection code is `paraphrase`. The original post stays. Nothing is sent to X.

`source_post.reach_ratio` uses age at capture. Other creators' Study cards keep the ratio supplied on the example. They are not passed through this personal median.

## Status words ACC shows

`prepared`, `sent`, `awaiting_acknowledgement`, `awaiting_response`, `response_received`, `validated`, `completed`, `rejected`, `timed_out`, `provider_unavailable`, `usage_limit`.

`awaiting_acknowledgement` means the webhook POST timed out or the connection dropped after ACC had already created the result page. The run may still start. `provider_unavailable` means ACC could not prepare the brief, the settings are missing, or the webhook returned HTTP 408 or 5xx. `rejected` with `webhook_http` means HTTP 4xx. None of those are a usage limit.

## Source types ACC stores

Founder answers, AI questions, custom instructions, founder notes, AI summaries, proposed arguments, founder-approved arguments, AI drafts, founder-edited drafts, and confirmed-published text are separate rows. Interview answers are read back through the existing `retrieve` path as `answer:<project id>:<turn id>`. They are not copied into Notion or the Idea Bank. AI suggestions are not retrieved as beliefs. A saved draft is not a published post. An edit or challenge of a proposal or draft is a `writing_events` row on scope `article:<project id>`, which the existing writing-learning selection can see.
