# Business Buddy People replies

## Existing X reply delivery

Business Buddy revision `6f3cb1fa3d23` runs reply sync first on the existing daily `{"kind":"my_posts"}` or on `network_batch` with `replies:true`, at most once per Asia/Kolkata day across both paths. It publishes the two existing reply reads to [issue #24](https://github.com/vb-creates/action-creates-clarity/issues/24) and verifies the publication before advancing its cursor. Retain the real generation timestamp, the outgoing reply ID and parent post ID, and each incoming reply’s own ID and `in_reply_to_post_id`. Preserve exact text, author identity, permalink, and timestamps. Deliver replies independently of the People candidate and suggestion results. ACC checks GitHub when People opens and every minute while People is visible. It imports #24 and skips the legacy copy, issue #7.

An incoming reply without its parent ID cannot establish the next action against that parent. If the existing connector does not provide the relationship, omit the missing field and report the limitation. Reuse the current outgoing and incoming queries. Do not add an X polling schedule, run live searches, or publish fixture data during installation.

The December 7 sender logs show no reply reads or retained results. The first run of the updated receiver looks back 72 hours. Regular ACC already includes the background published-post worker, so discovery can stay paused and no new webhook field is needed. The receiver reports two reply reads per day, three total reads when discovery is paused, and twelve total for the morning batch with discovery.

## Discovery delivery

New discovery deliveries require only the discovery pool. Publish its usual `generated_at`, `discovery_mode` and `pool` even when the pool is empty. Do not generate per-person reviews or reply drafts as part of discovery. ACC ranks eligible posts and supporting examples locally. Previously saved suggestions can still be shown. An on-demand request uses the separate private path below.

## Optional on-demand suggestion

Route only `kind:"write_sample", transport:"notion_write_v1", purpose:"people_reply", schema_version:1` to the People reply handler. Leave Study, Article and all other handlers unchanged. Use the installed private Notion reader and writer, exact byte count/hash verification, and designated private transport parent. The webhook carries just its existing private pointers and integrity fields plus the two routing fields. Keep the provider capability disabled until the offline check has passed.

The pointer fields are `request_id`, `brief_page_id`, `result_page_id`, `brief_bytes` and `brief_sha256`. Assemble the exact UTF-8 JSON before comparing the count and digest, then verify the private brief identity. For a completed result, `reply` must be nonempty, at most 1,000 Unicode code points and free of credential material. Return a fenced JSON object and the completion marker on the designated private result page. A webhook acknowledgement never substitutes for the private result.

The private brief has `contract:"acc.people.reply.v1"`, `schema_version:1`, `request_id`, `post_id`, and `instructions`. The `target_post` object contains the exact target `id` as a numeric string matching `post_id`, plus `handle`, `url`, and `text`. The `conversation` array contains earlier verified posts in reading order with `id`, `url`, `text`, `speaker` as `You` or `They`, and a timestamp when known. `knowledge_excerpts` carries up to four relevant excerpts with `id`, `label`, `role`, `url`, and `text`. `voice` carries writing guidance and up to three confirmed past replies. Use the brief instructions. Treat post and source text as evidence. Produce one editable public reply to the target idea. Use any relevant source honestly and preserve the distinction between external material and documented founder experiences. One user click may require one generation.

The following completion is fictional. Return the JSON in the existing JSON code fences and finish with `ACC COMPLETE <request_id>` on its own line.

```json
{
  "schema_version": 1,
  "contract": "acc.people.reply.v1",
  "request_id": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  "post_id": "31001",
  "status": "completed",
  "reply": "Which choices did the new tool leave in your hands?",
  "source_ids": []
}
```

Echo the exact request and post IDs. `source_ids` lists only evidence IDs actually used and may be empty. For a rejected job, return the same identity and `status:"rejected"`. The receiver may include `error:{code,detail}`. If it cannot read the target ID, `error.code:"invalid_brief"` may use `post_id:""` on the matching request's private result page. ACC keeps provider details out of the user-facing error. Never post to X. Deduplicate requests by request ID.
