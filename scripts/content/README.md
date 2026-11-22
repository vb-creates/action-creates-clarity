# Content engine reads

ACC does not call X. The routine does, on a tap or the first open of the IST day, and writes the result as the body of an open issue in `vb-creates/action-creates-clarity` with label `acc-feed`. Compact JSON, no fence, under 60,000 characters.

## Kinds ACC sends

| When | Body |
|---|---|
| First ACC open of the IST day | `{"kind":"network_batch","replies":true,"my_posts":true}` |
| Find 10 more (People only) | `{"kind":"network_batch"}` |
| Study → Sync now | `{"kind":"my_posts"}` |
| Study → Find outlier posts | `{"kind":"outliers"}` |

## Issues the routine writes

| Title | Who writes it |
|---|---|
| `acc-feed/my_posts.json` | The routine, after `my_posts` or the morning `my_posts:true` read |
| `acc-feed/outliers.json` | The routine, after `outliers` |
| `acc-feed/weekly_theme.json` | Brand Strategist, on Saturday after the issue goes out |

`weekly_theme.json` body:

```json
{"week_start":"YYYY-MM-DD","theme":"...","notes":"optional","set_by":"Brand Strategist","set_at":"ISO"}
```

`week_start` is the Monday of the theme week (Monday to Sunday). ACC shows that theme on Content when `week_start` is the current week or the most recent week already started. A theme dated next week shows on Weekly as next week's theme. Otherwise Content says "No theme set this week".

## my_posts: exact X read

One `get_users_posts` for VB. The tool takes `id`, not a username.

- id: `1841650704361881600`
- exclude replies
- max_results: 25. Another page only when a page comes back full.
- post.fields: `text,created_at,conversation_id,public_metrics`
- Do not send `author_id` as a post field. X rejects it.
- expansions: `referenced_posts,in_reply_to_user_id,author_id`

The usual-reach baseline is one read of his recent standalone posts. Store the median as a number. Do not put those baseline posts in the outlier library.

```bash
node scripts/content/my-posts.mjs --posts raw-posts.json --baseline raw-baseline.json --out my_posts.json
```

The file is `{ generated_at, posts: [{ id, text, created_at, views, replies, reposts, likes }], baseline, baseline_n }`. ACC saves `posts` by id and stores `baseline`. It does not copy the baseline read into the outlier library.

A post is standalone when it has no `in_reply_to_user_id`, no `replied_to` or `retweeted` reference, and `conversation_id` is its own id when X sends one. Quote posts stay.

## outliers: 3× and creators only

```bash
node scripts/content/outliers.mjs --in rows.json --out outliers.json
```

Input rows need `views`, `usual`, and `user.username`. The script drops a row under 3× and drops brand or company accounts (`beehiiv`, `account_type` of brand or company, or a bio that says it is an official account). Creator accounts only. ACC applies the same bar when it reads `acc-feed/outliers.json`.
