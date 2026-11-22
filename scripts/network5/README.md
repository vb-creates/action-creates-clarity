# Network 5 and comment reads

This folder is fetched as-is by the Grok routine. It has no dependencies and it does not call the network. The routine does the X reads, saves the raw JSON, then runs this script.

`since:` is not valid in a query. Put the window in `start_time`. Replace every `{{start_time}}` in `queries.json` before the call.

- Network 5: `start_time` is now minus 3 days, UTC, ISO-8601 (`2026-11-19T04:30:00Z`).
- Comments: `start_time` is now minus 48 hours, same format.

Each search asks for at most 25 posts. Expansions are `author_id`. User fields are `username,name,description,public_metrics`. Post fields are `created_at,public_metrics,author_id,conversation_id,in_reply_to_user_id,referenced_tweets`.

## Pass 1, search

Run the eight `search_posts_all` entries under `network5`. Save each response at the `raw` filename.

```bash
node scripts/network5/build-feed.mjs --kind network5 --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That writes `out/network5_pool.json` and `out/candidates_for_pass2.json`. The candidate file is the top 15 accounts from pass 1.

## Pass 2, their own posts

For each `user_id` in `candidates_for_pass2.json`, call `get_users_posts` with `max_results` 10 and replies and retweets excluded. Save the body as `raw/posts-<user_id>.json`. Use the same 3-day `start_time`.

```bash
node scripts/network5/build-feed.mjs --kind candidates --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That overwrites `out/network5_pool.json`. Commit `feed/network5_pool.json` on `acc-sync`.

Weights and excludes live in `config.json`. A person needs a post in the last 3 days that matches a niche term, and a follower count inside the band. Vaibhav, the named accounts he does not pitch, brand bios, and accounts with no recent on-topic post are left out.

## Comments

`get_users_posts` for user id `1841650704361881600` (VaibhavCreates) over 48 hours, saved as `vb-posts-48h.json`. Plus `search_posts_all` for `to:VaibhavCreates is:reply`, saved as `replies-to-vb.json`.

```bash
node scripts/network5/build-feed.mjs --kind comments --raw ./raw --out ./out --now 2026-11-22T10:00:00+05:30
```

That writes `out/my_post_comments.json`. Commit it as `feed/my_post_comments.json`. Only replies whose conversation is one of VB's own posts from the last 48 hours are kept. VB's own replies are dropped. A reply deeper in the thread is kept only when it is addressed to VB.
