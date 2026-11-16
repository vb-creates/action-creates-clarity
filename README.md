# acc-sync

This orphan branch is the drop between VB's laptop and the Reply guy box. No other branch writes these paths.

The laptop is the only writer of `sync/events/`. The box is the only writer of `feed/reply_guy_contacts.json`.

## feed/reply_guy_contacts.json

A full snapshot. ACC imports it with the same path as `npm run sync:people`.

Schema v2 adds `schema_version: 2` and `queues.counts` (`new_today`, `waiting`, `my_comments`, `followup_due`). Each person has `queue` (`new_today`, `waiting`, `my_comments`, `followup_due`, or null) and `queue_reason`. Null stays off the tabs and remains on `/people/all`. Precedence when a feed has no `queue` is my_comments, then followup_due, then waiting, then new_today. New today uses `surfaced_at` on a `new_person` suggestion.

`next_draft` is an object. Each `suggestions[].drafts[]` item is an object too. Any field may be null. A draft has `label`, `variation`, `situation`, `style`, `text`, optional `intent_url`, optional `angle`, optional `placeholder`, and `reply_target`:

```json
{
  "tweet_id": "1",
  "url": "https://x.com/someone/status/1",
  "author_handle": "someone",
  "author_name": "Someone",
  "text": "The post text.",
  "created_at": "2026-11-15T09:00:00+05:30",
  "parent_post": {"url": "https://x.com/other/status/2", "author_handle": "other", "text": "The parent."}
}
```

`parent_post` may be null. ACC uses `label` as the link text when it is present. Otherwise it builds `V{variation} · {situation} · {style}` and drops a leading number on `style`. The link is `intent_url` when that is https, otherwise `https://x.com/intent/post?in_reply_to={tweet_id}&text=...`. A null `reply_target` shows "Post text not in feed yet" and the post link. Older feeds may still use `post_text`, `post_author_handle`, `post_author_name`, `posted_at`, and `reply_to_url`.

A v1 snapshot still imports. Example:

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

`action` is `vb_replied`, `they_replied`, `opt_out`, `vb_dm`, `they_replied_dm`, `skip`, `vb_sent_invite`, `vb_no_dm`, `vb_remind_later`, `dm_self_rating`, or `undo`. `side` is `vb`, `them`, or empty for opt-out. `draft_used` is null when no draft was sent. `stage_after` is `opt_out`, `dormant`, or `in_conversation` when that is the cadence status, otherwise the stage (`engaging`, `dm`, `public`). `next_due` is the next date ACC will surface, or empty when the cadence has stopped. `at` is IST, offset `+05:30`.

`vb_sent_invite` means VB sent the newsletter invite. `side` is `vb`, `stage_before` is `sell_due`, `stage_after` is `invited`, and `draft_used.intent_url` is empty. A local `vb_sent_invite` keeps that person out of Newsletter invite due even when a later feed still says `sell_due`. `undo` is a new line whose `undoes_event_id` is the event that no longer counts. ACC does not rewrite or delete the original line. A second undo of the same id is not written.

## Day 1 DM fields

`dm_brain` replaces `profile`, `fit`, and `dm_drafts_by_option` for Day 1. Those three stay readable so an older snapshot still imports. The full object, the confidence gates, and the record are in `feed/README.md`.

`vb_no_dm` means VB chose Don't DM. `stage_after` is `no_dm` and `next_due` is empty.

`vb_remind_later` means VB chose Remind me later. `next_due` is the date the card returns.

`dm_self_rating` means VB rated the suggested DM. `stage_after` is `yes`, `yes_after_edit`, or `no`. `draft_used.text` is the text he saw, including an edit. `intent_url` is empty.
