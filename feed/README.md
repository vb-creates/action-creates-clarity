# Day 1 field: dm_brain

`dm_brain` is the Day 1 object on each person in `feed/reply_guy_contacts.json`. Reply guy writes the research, facts, unknowns, `recommended_dm`, and `alternatives`. Brand Strategist writes `relationship_level`, `expertise_relative`, `posture`, `need_evidence`, `inferences`, `best_move`, `confidence`, and `why`. Chief writes `quality_check`. ACC reads the object and enforces the gates. Leave a field out when you do not have it. Do not invent a value.

`profile`, `fit`, and `dm_drafts_by_option` are superseded for Day 1. ACC still reads them so an older snapshot imports. The Day 1 screen does not render those drafts.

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

`relationship_level`: 0 stranger, 1 VB replied publicly, 2 they replied publicly, 3 repeated public contact, 4 DM conversation, 5 ongoing.

`state`: `stranger`, `public_one_way`, `public_two_way`, `dm_open`, `conversation`, `active`, `invited`, `subscribed`, `dormant`, `opt_out`.

`facts` are stated or observed only: `{text, source_url}`.

`inferences` are `{text, confidence}` from 0 to 100. They may only become questions in a DM.

`unknowns` is a list of strings. They are never turned into advice.

`expertise_relative` is `learning`, `similar`, `more_experienced`, or `expert`, with evidence and confidence. A confidence under 50 means peer. An object `{level, evidence, confidence}` is the full form. A string is the level alone.

`posture` is `learner`, `peer`, or `helper`.

`need_evidence` is `{quote, source_url}` or null.

`best_move` is `no_dm`, `appreciation`, `peer_question`, `resource_share`, `done_for_you`, or `collab_or_later_invite`.

`confidence` is 0–100. Gates: under 50 is public only (`no_dm`); 50–70 is appreciation or a peer question; 70–85 is a resource share; 85 or higher is done-for-you, and only when `artifact` is set. `collab_or_later_invite` uses the 85 gate.

`why` is one or two plain sentences.

`evidence_urls` are the exact post or reply URLs used.

`recommended_dm` is one message, or null when `best_move` is `no_dm`.

`alternatives` is at most 2.

`artifact` is `{title, file_path_or_url, made_from_urls}` or null. `done_for_you` is not allowed without it.

`quality_check` is pass or fail on `facts_supported`, `no_invented_problem`, `not_advising_more_qualified`, `tied_to_real_exchange`, `makes_sense_without_newsletter`, `no_fake_artifact`, `no_unneeded_link`, `small_ask`, `not_ai_audit_tone`. Any fail means no DM.

`next_review` is `{date, reason}`. Day 4 and Day 7 are review dates. They do not mean send.

`record` is `{history, goals_problems, promises, value_history, ask_history, response_history, newsletter_attribution}`. `history` items are `{date, type, url, note}`. `url` may be null. ACC links the exact URL when it is present.

Optional keys. ACC shows these when they are present and ignores any other key.

- `relationship_reason`: why the relationship level was chosen. Shown with the relationship.
- `posture_reason`: why the posture was chosen. Shown with the posture.
- `need_note`: context when there is no stated need, or beside `need_evidence`.
- `rejected_moves`: an object. Each key is a move and each value is the reason it was rejected. Shown with the why.
- `identity`: `{name, handle, bio, followers, location, links, profile_url, pinned_post_url}`. Shown on the person record.
- `recent_posts`: `[{date, url, type, text}]`. Shown on the person record, each `url` left exact.

## Events the laptop appends

`vb_no_dm`: VB chose Don't DM. `stage_before` is the queue, `stage_after` is `no_dm`, `next_due` is empty. The DM card stays hidden. `draft_used.reply_to_tweet_id` is the post ACC already put back on To reply. When that id is empty, no post was cached: put their next public post in To reply.

`vb_remind_later`: VB chose Remind me later. `next_due` is the date the card returns. `stage_after` stays the queue.

`dm_self_rating`: VB rated "Would I have sent this myself?". `stage_after` is `yes`, `yes_after_edit`, or `no`. `draft_used.text` is the message he was looking at, including an edit. `draft_used.intent_url` is empty.
