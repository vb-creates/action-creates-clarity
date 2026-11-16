# Day 1 DM fields

Reply guy writes `profile` once, from a free X read, and writes `dm_drafts_by_option`. Brand Strategist writes `fit`. ACC reads these fields. It does not fetch X. Leave a field out when you do not have it. Do not invent a value.

## profile

```json
{
  "bio": "Builds in public.",
  "followers": 1200,
  "pinned": "https://x.com/_waela/status/2120166579908256136",
  "recent_posts": ["short line from a recent post"],
  "links": ["https://example.com"],
  "newsletter": "https://example.com/newsletter",
  "fetched_at": "2026-11-16T12:00:00+05:30"
}
```

`followers` is a number or omitted. `newsletter` is a URL, `"none"`, or omitted. `recent_posts` is up to about 20 short lines. `pinned` is a status URL or omitted.

## fit

`verdict` is `dm` or `skip`. Each `options[].id` is one of `positioning`, `content`, `media`, `distribution`.

```json
{
  "is_audience": true,
  "growing_newsletter": false,
  "verdict": "dm",
  "reasoning": "They replied about distribution.",
  "options": [
    {"id": "distribution", "they_have": "an audience", "they_lack": "a subscribe path", "we_can_do": "a short DM about the newsletter"}
  ],
  "written_at": "2026-11-16T12:00:00+05:30",
  "written_by": "brand_strategist"
}
```

## dm_drafts_by_option

Keys are option ids. Each list has up to five drafts. `source_post_url` is the exact post the draft names. `dm_drafts.day1`, `day4`, and `sell` stay as they are when this object is absent.

```json
{
  "distribution": [
    {
      "v": 1,
      "text": "Your line about becoming your own channel.",
      "source_post_url": "https://x.com/_waela/status/2120166579908256136",
      "label": "V1 · distribution",
      "drafted_at": "2026-11-16T12:00:00+05:30",
      "drafted_by": "reply_guy"
    }
  ]
}
```
