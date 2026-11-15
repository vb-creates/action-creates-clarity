# acc-sync

This orphan branch is the drop between VB's laptop and the Reply guy box. No other branch writes these paths.

The laptop is the only writer of `sync/events/`. The box is the only writer of `feed/reply_guy_contacts.json`.

## feed/reply_guy_contacts.json

A full snapshot. ACC imports it with the same path as `npm run sync:people`.

```json
{
  "generated_at": "2026-11-15T11:11:41+05:30",
  "source": "reply_guy",
  "people": [
    {
      "handle": "@someone",
      "display_name": "Someone",
      "x_user_id": "123",
      "exchanges": [
        {"date": "2026-11-15T09:05:00+05:30", "side": "them", "type": "they_replied_to_vb", "link": "https://x.com/someone/status/1", "note": ""}
      ],
      "next_draft": {
        "kind": "public_reply",
        "text": "The invoicing page is the part I would keep.",
        "reply_to_url": "https://x.com/someone/status/1",
        "reply_to_tweet_id": "1",
        "drafted_at": "2026-11-15T10:40:00+05:30",
        "drafted_by": "reply_guy"
      },
      "suggestions": [
        {
          "post_url": "https://x.com/someone/status/1",
          "drafts": [
            {
              "n": 1,
              "situation": "01",
              "style": "Attention + Perspective",
              "text": "One specific reply.",
              "intent_url": "https://x.com/intent/post?in_reply_to=1&text=One%20specific%20reply."
            }
          ]
        }
      ]
    }
  ]
}
```

`next_draft` may also be a plain string. That becomes a public reply on the latest them-side link. `suggestions[].drafts[]` each need `text` and `intent_url`. ACC shows `next_draft` first, then the suggestion drafts, and drops a later draft whose text matches an earlier one.

## sync/events/YYYY-MM-DD.jsonl

One JSON object per line. The laptop appends a line when VB taps I replied, They replied, or Opt-out. A repeated `event_id` is ignored.

```json
{"event_id":"8c1b2a3e-0000-4000-8000-000000000001","handle":"someone","x_user_id":"123","action":"vb_replied","side":"vb","at":"2026-11-15T11:20:00+05:30","draft_used":{"source":"suggestion","text":"One specific reply.","n":1,"reply_to_tweet_id":"1","intent_url":"https://x.com/intent/post?in_reply_to=1&text=One%20specific%20reply."},"stage_before":"engaging","stage_after":"dm","next_due":"2026-11-16","acc_commit":"62417b0"}
```

`action` is `vb_replied`, `they_replied`, or `opt_out`. `side` is `vb`, `them`, or empty for opt-out. `draft_used` is null when no draft was sent. `stage_after` is `opt_out`, `dormant`, or `in_conversation` when that is the cadence status, otherwise the stage (`engaging`, `dm`, `public`). `next_due` is the next date ACC will surface, or empty when the cadence has stopped. `at` is IST, offset `+05:30`.
