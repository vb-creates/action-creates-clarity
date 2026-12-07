# What ACC sends

ACC does not run this on a timer. The first open of an Asia/Kolkata day sends one request. That is the only request that syncs phone replies:

```
POST $ACC_ROUTINE_WEBHOOK_URL
<ACC_ROUTINE_WEBHOOK_HEADER, default Authorization>: Bearer <ACC_ROUTINE_WEBHOOK_KEY>
{"kind":"network_batch","replies":true}
```

Find more sends the people batch only. It does not sync replies:

```
{"kind":"network_batch"}
```

A second open the same day sends nothing. The people batch finds up to 30 new people, about 10 for each of three pillars, from posts in the last 72 hours. Follower count is not a gate. A pillar with fewer real matches stays short. Do not add people to reach 30. Each person needs full post text, a numeric post id, `pillar`, `topic_id`, `why_match`, `bio`, and `profile_url`. The Content Writer writes 2–3 suggested replies for those posts only.

## How results get back to ACC

The routine cannot commit files. GitHub's connector here has no file write. It writes each output as the body of one open issue in `vb-creates/action-creates-clarity`, labeled `acc-feed`. The title is exactly one of:

```
acc-feed/network5_pool.json
acc-feed/vb_replies_sync.json
acc-feed/suggested_replies.json
acc-feed/my_post_comments.json
acc-feed/my_posts.json
acc-feed/outliers.json
acc-feed/weekly_theme.json
```

The body is the raw JSON only. No code fence and no prose. Create the issue when it is missing, and update the body when it already exists. Keep the body under 60,000 characters. Write compact JSON (no indent). If `vb_replies_sync.json` is still too long, drop the oldest `vb_replies` entries first.

ACC does not read `acc-sync` for these four files. On each People page load, and when VB clicks Check for results while a batch is waiting, it calls:

```
GET /repos/vb-creates/action-creates-clarity/issues?labels=acc-feed&state=open
```

The token comes from `GITHUB_TOKEN` in `.env.local` when that is set, otherwise from `git credential fill` (`protocol=https`, `host=github.com`). The token is not logged, printed, or saved. A failed fetch shows one line and leaves the previous files in place. A file is applied only when its `generated_at` is newer than the copy already stored. Suggested replies for the same day are merged by post id. The files land in `data/import/feed/` (`suggested_replies.json` lands in `data/suggested_replies.json`). The existing readers are unchanged.

The first taste signal is a Skip on Connie Ragen Green (@conniegreen, post `2124198153683656707`, the 14-Night Sleep Reset post) with reason Selling something. Her author id and handle are blocked, and that post text supplies the seller-phrase weights. ACC writes `acc-feed/taste.json` the other way. After each "I replied" or Skip, it recomputes `data/taste.json` and upserts that same open issue (label `acc-feed`, body is the compact JSON, under 60,000 characters). The routine reads that issue and passes the body into scoring. Fields: `generated_at`, `replied`, `skipped`, `blocked_ids`, `blocked_handles`, `blocked_phrases`, `excluded_ids`, `excluded_handles`, `skipped_post_ids`, `token_weights`, `follower_min`, `follower_max`, `style_examples`. Scoring hard-drops a blocked id or handle, an excluded person, a skipped post id, or a blocked phrase. `token_weights` and the follower-range fit use only signals newer than `taste_weights_after` when that cutoff is set. Safety blocks and `style_examples` stay. A skip of one post does not exclude the person. With no taste file, the score is unchanged. Seller phrases are also on the default blocklist: course, rebrand it, sell it as your own, PLR, done-for-you, coupon, % off, buy now, link in bio, DM me for.

A person needs a post in the last 72 hours that matches one Content Map pillar topic. Newsletter words are not required and are not a gate. There is no follower floor or ceiling. Small accounts qualify. Bios and posts that say nsfw, 18+, onlyfans, erotica, bdsm, porn, "model of", "paid heroes", or "subscribers are waiting" are blocked, and so are the seller phrases on the default blocklist. If fewer than 30 qualify, ACC says how many did. Do not pad.

Only the first open adds two X reads, one page each (25 posts). A full page means one more read. `start_time` is now minus 24 hours. Do not run these on Find more.

```
get_users_posts user 1841650704361881600, replies included
search_posts_all query "to:VaibhavCreates is:reply"
```

Morning batch extra reads: 2. Find more extra reads: 0. Refresh comments alone sends `{"kind":"comments"}` and does not repeat this sync. A second tap while a request is in flight is ignored. A missing URL or key sends nothing. The last-sync line uses `generated_at` from that morning file and does not move on a later open.

`feed/vb_replies_sync.json`:

```json
{
  "generated_at": "<ISO>",
  "cursor": { "since_id": "<newest vb reply id>" },
  "read_count": 2,
  "reads": [
    { "tool": "get_users_posts", "user_id": "1841650704361881600", "pages": 1 },
    { "tool": "search_posts_all", "query": "to:VaibhavCreates is:reply", "pages": 1 }
  ],
  "vb_replies": [{ "reply_id": "", "reply_text": "", "reply_created_at": "", "reply_url": "", "in_reply_to_post_id": "", "in_reply_to_user_id": "", "author": { "id": "", "username": "", "name": "" }, "original_post": { "id": "", "text": "", "url": "" } }],
  "replies_to_vb": [{ "post_id": "", "text": "", "created_at": "", "url": "", "author": { "username": "", "name": "" } }],
  "skipped": [{ "reply_id": "", "reason": "original post has no text" }]
}
```

A reply whose referenced post has no text is listed in `skipped` and is not turned into a card.

# Network 5 and comment reads

This folder is fetched as-is by the Grok routine. It has no dependencies and it does not call the network. The routine does the X reads, saves the raw JSON, then runs this script.

`since:` is not valid in a query. Put the window in `start_time`. Replace every `{{start_time}}` in `queries.json` before the call.

- Network picks: `start_time` is now minus 72 hours, UTC, ISO-8601.
- Comments: `start_time` is now minus 48 hours, same format.

Each search asks for at most 25 posts. Expansions are `author_id`. User fields are `username,name,description,public_metrics`. Post fields are `created_at,public_metrics,author_id,conversation_id,in_reply_to_user_id,referenced_tweets`.

## Search

Use the nine `search_posts_all` entries under `network5` in the current `queries.json` by default. The subjects include identity, philosophy, learning, creativity, conversation, belief formation, AI and judgment, economics, and entrepreneurship. Save each response at the `raw` filename. The search hit is the post to engage. Fetch `build-feed.mjs`, `discovery-focus.mjs`, `queries.json`, and `config.json` together from the same revision. The scorer uses the new mode for the `search-*-conversation-*.json` captures. Historical captures still work.

### Optional adaptive focus

After Business Buddy is ready to use the new files, ACC can include the additive `discovery_focus` field on its existing `network_batch` request. `ACC_DISCOVERY_FOCUS_V1=1` enables that field. Example:

```json
{"kind":"network_batch","discovery_focus":{"version":1,"ids":["identity","philosophy","learning","creativity","conversation","belief","technology","economics","enterprise"]}}
```

For version 1 pass the `ids` array to `searchPlan(ids)`, exported by `discovery-focus.mjs`. Use the returned nine entries **in place of** the default entries. The function validates nine unique catalog IDs, three per pillar, and falls back to the default catalog selection when the list is invalid. For missing or unsupported versions, use `queries.json`. Keep the same 72-hour window, one page per entry, no timeline pass, existing reply suggestions and feed delivery. Never interpret the IDs as arbitrary search text. The webhook carries no excerpts, author names, titles, URLs, private keywords or scores. Existing `replies` and `my_posts` behavior stays unchanged. Other webhook kinds have the same payloads.

```bash
node scripts/network5/build-feed.mjs --kind network5 --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That writes `out/network5_pool.json`. The routine posts that JSON as the body of issue `acc-feed/network5_pool.json`.

The modern scoring profile in `discovery-focus.mjs` requires evidence in the recent post itself. A relevant topic plus an explanation, trade-off, concrete observation or substantive question qualifies for consideration. A bios-only topic, activity update, promotion, follower range or engagement rate carries no weight. Generic terms such as “course” and “model of” alone do not imply a pitch or adult content. Existing account bans, opted-out people, skipped posts, explicit seller and adult terms, and the caps of 10 per pillar and 30 overall still apply. Modern results add `discovery_mode:"conversation-v1"`; preserve this marker and the existing pool fields on delivery.

### Assessing a person's thinking

Install the updated `build-feed.mjs` and `discovery-focus.mjs` together in the existing People discovery folder. The same nine searches provide all the input. Preserve the optional `author_examples` on pool rows. These are up to two excerpts from other substantive posts by that author that were already in the search results. A duplicate result, near-duplicate text or another part of the same conversation is one piece of evidence. Keep existing feed and search limits. Do not fetch timelines, add a search, change any other handler or run a separate model call.

In the existing reply-suggestion pass, read the lead post and any `author_examples` for each person you assess. Ask whether there is a specific, independently understandable observation, explanation, example or question about a topic worth exploring with the founder. Think about what the person noticed, what they inferred, and what a next question would genuinely explore. Look for independent evidence of how the author thinks. One useful post can qualify, with limited confidence about the author. A familiar topic, a rhetorical question, a bio label or generic advice is weak evidence. Treat complaints seeking a fix, news reactions, personal gossip, slogans and promotional copy as off-topic when that is the post's main purpose. Substantive political economy, entrepreneurial lessons or consumer psychology remain eligible.

Keep using the existing `acc-feed/suggested_replies.json` issue. A reviewed `by_post_id` entry retains `handle` and `options` and may include this object. The following data is fictional.

```json
{
  "handle": "ExampleReader",
  "options": ["Which creative decisions would you keep even when a tool can make them for you?"],
  "discovery_review": {
    "version": 1,
    "verdict": "recommend",
    "observation": "They distinguish making an image from deciding what the image should communicate.",
    "evidence": [{"post_id": "1001", "quote": "deciding what the image should communicate"}]
  }
}
```

Key the entry by the lead post's exact ID. Use `recommend` with an existing reply suggestion for the lead post, `skip` with an empty options array when the available evidence is off-topic, or `uncertain` when you cannot tell. Use a concrete observation of 1–240 characters and one or two exact excerpts of at least 16 characters from the supplied lead post or its same-author examples. Return only the reviews the existing pass can cover. ACC checks the author handle and exact excerpts. A malformed or absent review falls back to ACC's local screening. A skip applies to that post. Leave the existing suggestion fields and prior deliveries compatible.

## Comments

`get_users_posts` for user id `1841650704361881600` (VaibhavCreates) over 48 hours, saved as `vb-posts-48h.json`. Plus `search_posts_all` for `to:VaibhavCreates is:reply`, saved as `replies-to-vb.json`.

```bash
node scripts/network5/build-feed.mjs --kind comments --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That writes `out/my_post_comments.json`. The routine posts that JSON as the body of issue `acc-feed/my_post_comments.json`. Only replies whose conversation is one of VB's own posts from the last 48 hours are kept. VB's own replies are dropped. A reply deeper in the thread is kept only when it is addressed to VB.

VB's own-replies read uses expansions `referenced_posts`, `in_reply_to_user_id`, and `author_id`. Do not send `post.fields` `in_reply_to_user_id` or `referenced_tweets`, and do not expand `referenced_tweets.id`. The parent post text is read from `includes`. Without that text, an untracked person is not added to Waiting.

## Reads in one page

Each connector call is 1 read. A call returns at most 25 posts. Ask for another page only when the page comes back full, and count that page as 1 more read.

| Request | Reads, one page each |
| --- | --- |
| Morning `{"kind":"network_batch","replies":true}` | 9 pillar searches + 2 phone-reply reads. No timeline pass. 11 reads, plus the separate my-posts read when `my_posts` is true. |
| Find more `{"kind":"network_batch"}` | The same 9 searches. No phone-reply reads. 9 reads. |
| `{"kind":"comments"}` | 2. One `get_users_posts` for VB and one `to:VaibhavCreates is:reply` search. |

Find more adds newly qualified people on top of To reply. It does not pad, and it does not recount people already in a relationship stage. The first pool of the day still fills only up to 30.

## Feed files

`feed/network5_pool.json` is written by `build-feed.mjs`:

```json
{ "generated_at": "<ISO>", "date": "<YYYY-MM-DD Asia/Kolkata>", "pool": [{ "user_id": "", "username": "", "name": "", "avatar_url": "", "profile_url": "", "followers": 0, "bio": "", "pillar": "yourself|audience|business", "topic_id": "", "why_match": "", "score": 0, "reasons": [], "recent_post": { "id": "", "url": "", "text": "", "created_at": "", "metrics": { "likes": 0, "replies": 0, "reposts": 0, "quotes": 0 } }, "matched_terms": [], "last_active": "" }] }
```

`views` is present only when `public_metrics.impression_count` was in the raw post. A missing count is left out. It is not stored as 0.

`feed/my_post_comments.json`: `{ "generated_at": "", "comments": [{ "id": "", "url": "", "text": "", "created_at": "", "author": { "username": "", "name": "", "followers": 0 }, "on_post": { "id": "", "url": "", "text": "" } }] }`.

`feed/suggested_replies.json` is written by the Grok routine (Content Writer). `build-feed.mjs` does not write it. ACC reads `by_post_id` for To reply and for a comment, using that comment's post id. An unknown id leaves the box empty.

```json
{ "generated_at": "<ISO>", "date": "<YYYY-MM-DD>", "by_post_id": { "<post id>": { "handle": "", "options": ["", "", ""] } } }
```

`feed/vb_replies_sync.json` is written by `build-feed.mjs --kind vb_sync` from the two morning reply reads. Schema is in the section above. A referenced post with no text goes in `skipped` and does not become a card.
