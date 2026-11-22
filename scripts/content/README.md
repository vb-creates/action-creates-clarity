# Content engine reads

ACC does not call X. The routine does, on a tap or the first open of the IST day, and writes the result as the body of an open issue in `vb-creates/action-creates-clarity` with label `acc-feed`. Compact JSON, no fence, under 60,000 characters.

## Kinds ACC sends

| When | Body |
|---|---|
| First ACC open of the IST day | `{"kind":"network_batch","replies":true,"my_posts":true}` |
| Find 10 more (People only) | `{"kind":"network_batch"}` |
| Study → Sync now | `{"kind":"my_posts"}` |
| Study → Find outlier posts | `{"kind":"outliers"}` |
| Study → Find trending | `{"kind":"trending"}` |
| Write → tap a pattern, or New sample | `write_sample`, below. The HTTP response is only an acceptance |

## Issues the routine writes

| Title | Who writes it |
|---|---|
| `acc-feed/my_posts.json` | The routine, after `my_posts` or the morning `my_posts:true` read |
| `acc-feed/outliers.json` | The routine, after `outliers` |
| `acc-feed/trending.json` | The routine, after `trending` |
| `acc-feed/weekly_theme.json` | Brand Strategist, on Saturday after the issue goes out |
| `acc-feed/write_sample.json` | The routine, after `write_sample`. The webhook response is only an acceptance |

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
- post.fields: `text,note_tweet,created_at,conversation_id,public_metrics,attachments,entities`
- Do not send `author_id` as a post field. X rejects it. Ask for the author with the expansion.
- expansions: `author_id,attachments.media_keys,referenced_posts,in_reply_to_user_id`
- media.fields: `media_key,type,url,preview_image_url,width,height`
- user.fields: `id,name,username,profile_image_url`

Full text is `note_tweet.text` when that object is present, otherwise `text`. Drop a trailing `t.co` link only when its expanded URL is a photo or video. Photos use `media.url`. Video uses `preview_image_url`. Map `attachments.media_keys` onto `includes.media`. `public_metrics` supplies `reply_count`, `repost_count` (or `retweet_count`), `like_count`, `bookmark_count`, and `impression_count`.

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

The same post fields, expansions, media.fields, and user.fields as the my_posts read. Input rows need `views`, `usual`, and `user.username`. A raw bundle (`data` plus `includes.media` and `includes.users`) is shaped first: full text, media, author name, avatar, and the five public_metrics counts. The script then drops a row under 3× and drops brand or company accounts (`beehiiv`, `account_type` of brand or company, or a bio that says it is an official account). Creator accounts only. ACC applies the same bar when it reads `acc-feed/outliers.json`.

## trending

Find trending is its own tap. ACC sends `{"kind":"trending"}` only then. It is not part of the first open and not part of Find outlier posts.

Three searches, each one page of 25, replies excluded. Same post.fields, expansions, media.fields, and user.fields as my_posts:

```
search_posts_all query: newsletter -is:reply lang:en
search_posts_all query: ("email list" OR "email lists" OR mailchimp OR "email platform") -is:reply lang:en
search_posts_all query: (copywriting OR storytelling OR "storytelling hooks") -is:reply lang:en
```

```bash
node scripts/content/trending.mjs --in raw.json --out trending.json
```

The script keeps a topic only when at least two creator posts have a real `https://x.com/<handle>/status/<id>` link and the post text itself contains that topic's word: newsletter, email list, mailchimp, email platform, copywriting, storytelling, or hooks. The label is that word's group (Newsletters, Email lists, or Writing). A group that would need a made-up title is dropped. Each kept post gets `why` from the word that appears in its text. At most 3 posts per topic. ACC reads `acc-feed/trending.json`.

## write_sample

ACC sends this only when he taps a pattern card, or the same body with `"again":true` when he taps New sample. It is not sent on first open. One model write per tap. The HTTP response is only an acceptance. ACC does not read a sample from it.

```json
{"kind":"write_sample","request_id":"<random id>","pattern":"Show the work","example":"https://x.com/<handle>/status/<id>","journal_today":true,"journal_id":4,"journal_text":"<today's journal, at most 2000 characters>","compass":{"reader":"<I want to reach>","struggle":"<they keep struggling with>","proof":"<proof I'm willing to show>","voice":"<what makes my writing mine>"},"flow":"What I tried → evidence → result or limitation → next step","example_text":"<the example post's stored text, at most 1500 characters>"}
```

`journal_text` is `""` when he has not journaled today. Each compass field is `""` when that Compass line is unset. `reader` is "I want to reach", and `voice` is "What makes my writing mine". `flow` is the stored pattern flow, or `""` when that pattern has none. `example_text` is `""` when the example post has no stored text. New sample adds `"again": true`. `journal_id` stays so ACC can cache the sample. The routine cannot read ACC's local database, so the text travels in this body.

The routine publishes an open issue titled `acc-feed/write_sample.json` with label `acc-feed`. Compact JSON, no fence:

```json
{"generated_at":"<ISO>","request_id":"<the same id>","pattern":"<name>","sample":"<text>","sources":["journal:<id>","notion:<page title>","compass","post:<url>"]}
```

The composer asks `GET /api/write-sample/status` every 12 seconds for up to 3 minutes. That route reads the local request and, while it is still pending, reads `acc-feed/write_sample.json` (the GitHub issue or the local copy). It does not POST the webhook and it does not create or edit an issue. For the first 20 seconds the line is `Sent to writer · m:ss`. After that it is `Writing your sample · m:ss`. A matching `request_id` shows `Ready, loading it in` and fills the composer. A missing webhook setting, a failed POST, or a failed GitHub read shows `Failed:` plus the plain cause, and Retry sends one new webhook. After 3 minutes with no sample the checks stop and the line is `Taking longer than usual`, with Retry. Load sample stays as a fallback. Opening Write does not say the sample is late. `Not ready yet. Tap Load sample again in a minute.` appears only after that fallback reads the issue and finds no match. Reopening after a match reads the cache and does not call the webhook again.
