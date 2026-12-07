# Business Buddy People replies

## Existing X reply delivery

In the normal `network_batch` flow, when `replies:true` was supplied, publish both existing reply reads to the open `acc-feed/vb_replies_sync.json` issue in `vb-creates/action-creates-clarity`. Retain the real generation timestamp, the outgoing reply ID and parent post ID, and each incoming reply’s own ID and `in_reply_to_post_id`. Preserve exact text, author identity, permalink, and timestamps. Deliver replies independently of the People candidate and suggestion results. Preserve the existing read budget and trigger. ACC checks this feed when People opens and every minute while People is visible. Those checks read GitHub.

An incoming reply without its parent ID cannot establish the next action against that parent. If the existing connector does not provide the relationship, omit the missing field and report the limitation. Reuse the current outgoing and incoming queries. Do not add an X polling schedule, run live searches, or publish fixture data during installation.

The active feed is [issue #24](https://github.com/vb-creates/action-creates-clarity/issues/24). Its last verified publication was November 30 at 05:29:50 IST. Discovery and its suggestions reached issues #23 and #25 on December 7. Trace the existing receiver runs for the first missing link: receipt of `replies:true`, the reply reads, feed assembly, or the GitHub issue update. Also check whether the cursor advanced without a successful publication. Report what the existing logs show and preserve the cursor if a read or publication fails. Report any connector or permission gaps without guessing missing records. Recover already retained results if available.

Unified ACC currently requests the existing X reply reads as part of its daily discovery request. The minute-by-minute check only imports deliveries. Verify whether the routine can also sync replies through the existing automatic daily published-post call, sharing any overlapping reads and reserving a single reply sync per Asia/Kolkata day across either entry point. If that needs an ACC request field or access change, report the exact change and read budget before enabling it. This is independent of whether Discover is open or paused.

## Optional on-demand suggestion

Route only `kind:"write_sample", transport:"notion_write_v1", purpose:"people_reply", schema_version:1` to the People reply handler. Leave Study, Article and all other handlers unchanged. Use the installed private Notion reader and writer, exact byte count/hash verification, and designated private transport parent. The webhook carries just its existing private pointers and integrity fields plus the two routing fields. Keep the provider capability disabled until the offline check has passed.

The pointer fields are `request_id`, `brief_page_id`, `result_page_id`, `brief_bytes` and `brief_sha256`. Assemble the exact UTF-8 JSON before comparing the count and digest, then verify the private brief identity. For a completed result, `reply` must be nonempty, at most 1,000 Unicode code points and free of credential material. Return a fenced JSON object and the completion marker on the designated private result page. A webhook acknowledgement never substitutes for the private result.

The private brief has `contract:"acc.people.reply.v1"`, `schema_version:1`, `request_id`, `post_id`, and `instructions`. The `post` object contains the exact target `handle`, `url`, and `text`. The `conversation` array contains earlier verified posts in reading order with `id`, `url`, `text`, and `speaker` as `You` or `They`. `knowledge` carries up to four relevant excerpts with `id`, `label`, `role`, `url`, and `text`. `voice` carries writing guidance and up to three confirmed past replies. Use the brief instructions. Treat post and source text as evidence. Produce one editable public reply to the target idea. Use any relevant source honestly and preserve the distinction between external material and documented founder experiences. One user click may require one generation.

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

Echo the exact request and post IDs. `source_ids` lists only evidence IDs actually used and may be empty. For a rejected job, return the same identity and `status:"rejected"`. Never post to X. Deduplicate requests by request ID. Verify routing, private read/write assembly and a canned completion offline. Once confirmed, ACC accepts `ACC_PEOPLE_REPLY_V1=1` with its existing private Notion and Business Buddy connections.
