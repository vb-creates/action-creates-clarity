# What ACC sends

ACC does not run this on a timer. The first open of an Asia/Kolkata day sends one request. That is the only request that syncs phone replies:

```
POST $ACC_ROUTINE_WEBHOOK_URL
<ACC_ROUTINE_WEBHOOK_HEADER, default Authorization>: Bearer <ACC_ROUTINE_WEBHOOK_KEY>
{"kind":"network_batch","replies":true}
```

Find 10 more sends the people batch only. It does not sync replies and it does not add X reads:

```
{"kind":"network_batch"}
```

A second open the same day sends nothing. The people batch finds up to 10 people (5K–50K followers, a post in the last 24 hours, a real topic signal), writes full post text and a numeric post id, and the Content Writer writes 2–3 suggested replies.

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

The first taste signal is a Skip on Connie Ragen Green (@conniegreen, post `2124198153683656707`, the 14-Night Sleep Reset post) with reason Selling something. Her author id and handle are blocked, and that post text supplies the seller-phrase weights. ACC writes `acc-feed/taste.json` the other way. After each "I replied" or Skip, it recomputes `data/taste.json` and upserts that same open issue (label `acc-feed`, body is the compact JSON, under 60,000 characters). The routine reads that issue and passes the body into scoring. Fields: `generated_at`, `replied`, `skipped`, `blocked_ids`, `blocked_handles`, `blocked_phrases`, `token_weights`, `follower_min`, `follower_max`, `style_examples`. Scoring hard-drops a blocked id, handle, or phrase, then adds `token_weights` and a follower-range fit. With no taste file, the score is unchanged. Seller phrases are also on the default blocklist: course, rebrand it, sell it as your own, PLR, done-for-you, coupon, % off, buy now, link in bio, DM me for.

A person still needs a post in the last 24 hours inside 5K–50K followers. A bare "substack", "subscribe", or "newsletter" mention is not enough. The bio needs an operator signal (founder, creator, marketing, writing, building online, newsletter) or the post needs to discuss the craft (list growth, email lists, lead magnets, newsletter ads, deliverability, writing, audience building). Bios and posts that say nsfw, 18+, onlyfans, erotica, bdsm, porn, "model of", "paid heroes", or "subscribers are waiting" are blocked. If fewer than 10 qualify, ACC says how many did.

Only the first open adds two X reads, one page each (25 posts). A full page means one more read. `start_time` is now minus 24 hours. Do not run these on Find 10 more.

```
get_users_posts user 1841650704361881600, replies included
search_posts_all query "to:VaibhavCreates is:reply"
```

Morning batch extra reads: 2. Find 10 more extra reads: 0. Refresh comments alone sends `{"kind":"comments"}` and does not repeat this sync. A second tap while a request is in flight is ignored. A missing URL or key sends nothing. The last-sync line uses `generated_at` from that morning file and does not move on a later open.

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

- Network picks: `start_time` is now minus 24 hours, UTC, ISO-8601.
- Comments: `start_time` is now minus 48 hours, same format.

Each search asks for at most 25 posts. Expansions are `author_id`. User fields are `username,name,description,public_metrics`. Post fields are `created_at,public_metrics,author_id,conversation_id,in_reply_to_user_id,referenced_tweets`.

## Pass 1, search

Run the eight `search_posts_all` entries under `network5`. Save each response at the `raw` filename.

```bash
node scripts/network5/build-feed.mjs --kind network5 --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That writes `out/network5_pool.json` and `out/candidates_for_pass2.json`. The candidate file is the top 15 accounts from pass 1.

## Pass 2, their own posts

For each `user_id` in `candidates_for_pass2.json`, call `get_users_posts` with `max_results` 10 and replies and retweets excluded. Save the body as `raw/posts-<user_id>.json`. Use the same 24-hour `start_time`. Request `profile_image_url` and `public_metrics` (that object includes `impression_count`).

```bash
node scripts/network5/build-feed.mjs --kind candidates --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That overwrites `out/network5_pool.json`. The routine posts that JSON as the body of issue `acc-feed/network5_pool.json`.

Weights and excludes live in `config.json`. A person needs a post in the last 24 hours, a follower count from 5,000 to 50,000, and a bio or post about newsletters, solopreneurs, or writing. The post must have full text and a numeric id. Vaibhav and the named accounts he does not pitch are left out. ACC shows up to 10 of them inside To reply. If fewer qualify, it shows that count.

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
| Morning `{"kind":"network_batch","replies":true}` | 8 pass-1 searches + up to 15 pass-2 `get_users_posts` + 2 phone-reply reads. That is 10 when nobody reaches pass 2, and 25 when all 15 candidates are fetched. |
| Find 10 more `{"kind":"network_batch"}` | The same 8 searches + up to 15 pass-2 reads. No phone-reply reads. 8 to 23. |
| `{"kind":"comments"}` | 2. One `get_users_posts` for VB and one `to:VaibhavCreates is:reply` search. |

Find 10 more adds the new people on top of To reply. It does not stop because 10 cards are already there. The first pool of the day still fills only up to 10.

## Feed files

`feed/network5_pool.json` is written by `build-feed.mjs`:

```json
{ "generated_at": "<ISO>", "date": "<YYYY-MM-DD Asia/Kolkata>", "pool": [{ "user_id": "", "username": "", "name": "", "avatar_url": "", "followers": 0, "bio": "", "score": 0, "reasons": [], "recent_post": { "id": "", "url": "", "text": "", "created_at": "", "metrics": { "likes": 0, "replies": 0, "reposts": 0, "quotes": 0 } }, "matched_terms": [], "last_active": "" }] }
```

`views` is present only when `public_metrics.impression_count` was in the raw post. A missing count is left out. It is not stored as 0.

`feed/candidates_for_pass2.json` is the pass-1 shortlist, at most 15 people: `{ "generated_at": "", "date": "", "users": [{ "user_id": "", "username": "" }] }`.

`feed/my_post_comments.json`: `{ "generated_at": "", "comments": [{ "id": "", "url": "", "text": "", "created_at": "", "author": { "username": "", "name": "", "followers": 0 }, "on_post": { "id": "", "url": "", "text": "" } }] }`.

`feed/suggested_replies.json` is written by the Grok routine (Content Writer). `build-feed.mjs` does not write it. ACC reads `by_post_id` for To reply and for a comment, using that comment's post id. An unknown id leaves the box empty.

```json
{ "generated_at": "<ISO>", "date": "<YYYY-MM-DD>", "by_post_id": { "<post id>": { "handle": "", "options": ["", "", ""] } } }
```

`feed/vb_replies_sync.json` is written by `build-feed.mjs --kind vb_sync` from the two morning reply reads. Schema is in the section above. A referenced post with no text goes in `skipped` and does not become a card.
