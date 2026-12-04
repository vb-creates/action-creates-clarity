# Feed fields for the Day 1 DM card

`dm_brain` is the Day 1 object. Reply guy, Brand Strategist, and Chief write it on a person in `feed/reply_guy_contacts.json`. ACC reads it and enforces the gates. ACC does not fetch X and does not invent a missing value.

`profile`, `fit`, and `dm_drafts_by_option` are superseded for Day 1. ACC still stores them so an older feed keeps importing. The Day 1 screen does not render those drafts.

## dm_brain

```json
{
  "relationship_level": 2,
  "state": "public_two_way",
  "facts": [{ "text": "She said you become your own distribution channel.", "source_url": "https://x.com/_waela/status/2120166579908256136" }],
  "inferences": [{ "text": "She may be growing without ads.", "confidence": 40 }],
  "unknowns": ["Whether positioning is a problem for her."],
  "expertise_relative": { "level": "more_experienced", "evidence": "She runs Weekwize.", "confidence": 40 },
  "posture": "learner",
  "need_evidence": null,
  "best_move": "peer_question",
  "confidence": 68,
  "why": "The exchange was about distribution.",
  "evidence_urls": ["https://x.com/_waela/status/2120166579908256136"],
  "recommended_dm": "hey Waela — what's actually been working?",
  "alternatives": ["enjoyed that exchange."],
  "artifact": null,
  "quality_check": {
    "facts_supported": "pass",
    "no_invented_problem": "pass",
    "not_advising_more_qualified": "pass",
    "tied_to_real_exchange": "pass",
    "makes_sense_without_newsletter": "pass",
    "no_fake_artifact": "pass",
    "no_unneeded_link": "pass",
    "small_ask": "pass",
    "not_ai_audit_tone": "pass"
  },
  "next_review": { "date": "2026-11-20", "reason": "Look again if she replies." },
  "record": {
    "history": [{ "date": "2026-11-10", "type": "they_replied", "url": "https://x.com/_waela/status/2120166579908256136", "note": "Exactly." }],
    "goals_problems": "",
    "promises": "",
    "value_history": [],
    "ask_history": [],
    "response_history": [],
    "newsletter_attribution": ""
  }
}
```

`relationship_level` is 0 stranger, 1 VB replied publicly, 2 they replied publicly, 3 repeated public contact, 4 DM conversation, 5 ongoing.

`state` is `stranger`, `public_one_way`, `public_two_way`, `dm_open`, `conversation`, `active`, `invited`, `subscribed`, `dormant`, or `opt_out`.

`expertise_relative.level` is `learning`, `similar`, `more_experienced`, or `expert`. A string is accepted. Confidence under 50 is treated as peer.

`posture` is `learner`, `peer`, or `helper`.

`best_move` is `no_dm`, `appreciation`, `peer_question`, `resource_share`, `done_for_you`, or `collab_or_later_invite`.

`confidence` gates: under 50 stays public (`no_dm`); 50–70 allows appreciation or a peer question; 70–85 allows a resource share; 85 or higher allows done-for-you, and only when `artifact` is set. `collab_or_later_invite` uses the 85 gate. ACC applies these gates even when the feed says otherwise.

`alternatives` is at most 2. `recommended_dm` is one message, or null when the move is `no_dm`.

`artifact` is `{title, file_path_or_url, made_from_urls}` or null.

`quality_check` is pass or fail on each of the nine checks above. Any fail means no DM.

`next_review` is `{date, reason}`. Day 4 and Day 7 are review dates. They do not mean send.

Optional keys. ACC shows these when they are present and ignores any other key.

- `relationship_reason`: why the relationship level was chosen.
- `posture_reason`: why the posture was chosen.
- `need_note`: a note when there is no `need_evidence`, or extra context beside it.
- `rejected_moves`: an object whose keys are moves and whose values are the reason each move was rejected.
- `identity`: `{name, handle, bio, followers, location, links, profile_url, pinned_post_url}`. Shown on the person record.
- `recent_posts`: `[{date, url, type, text}]`. Shown on the person record. Each `url` stays the exact URL.

## Events ACC appends

`vb_no_dm` is Don't DM. `stage_after` is `no_dm`, `next_due` is empty, and the DM card stays hidden. `draft_used.reply_to_tweet_id` is the cached post ACC put back on To reply. When that id is empty, no post was cached: Reply guy should put their next public post in To reply. ACC keeps a local waiting flag and shows that post on the next feed import.

`vb_remind_later` is Remind me later. `next_due` is the date the card returns.

`dm_self_rating` is "Would I have sent this myself?". `stage_after` is `yes`, `yes_after_edit`, or `no`. `draft_used.text` is the message VB was looking at, including his edit.
