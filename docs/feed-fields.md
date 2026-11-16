# Feed fields for the Day 1 DM card

Reply guy and Brand Strategist write these on a person in `feed/reply_guy_contacts.json`. ACC reads them. It does not fetch X, and it does not invent a value when a field is missing.

## profile

Written once by Reply guy from a free X read.

```json
"profile": {
  "bio": "Builds in public.",
  "followers": 1200,
  "pinned": "https://x.com/_waela/status/2120166579908256136",
  "recent_posts": ["short line from a recent post"],
  "links": ["https://example.com"],
  "newsletter": "https://example.com/newsletter",
  "fetched_at": "2026-11-16T12:00:00+05:30"
}
```

`newsletter` is a URL, `"none"`, or omitted. `followers` is a number or omitted. ACC shows "unknown" for anything omitted.

## fit

Written by Brand Strategist. `verdict` is `dm` or `skip`. `options[].id` is one of `positioning`, `content`, `media`, `distribution`. Other ids are not shown.

```json
"fit": {
  "is_audience": true,
  "growing_newsletter": false,
  "verdict": "dm",
  "reasoning": "They replied about distribution.",
  "options": [
    { "id": "distribution", "they_have": "an audience", "they_lack": "a subscribe path", "we_can_do": "a short DM about the newsletter" }
  ],
  "written_at": "2026-11-16T12:00:00+05:30",
  "written_by": "brand_strategist"
}
```

## dm_drafts_by_option

Written by Reply guy. Keys are option ids. Each list has up to five drafts. `source_post_url` is required; ACC flags a draft that omits it. `dm_drafts.day1`, `day4`, and `sell` stay as they are for cards that have no option picked yet.

```json
"dm_drafts_by_option": {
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
