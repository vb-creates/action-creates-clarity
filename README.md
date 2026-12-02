# ACC — Action Creates Clarity

ACC is VB's local daily check-in for posting and reaching people on X. It remembers what he said, drafts in his voice, and keeps the people and replies that would otherwise get lost.

ACC never posts, replies, or sends DMs. When a step needs VB (sign in to X, connect Notion, paste a key, Post, Reply, or Follow), ACC prepares it first and shows one Your turn card: a one-line instruction, one button that opens the right place, and I'm done. On return it checks what it can (the OAuth token, or the post via a read-only X lookup) and continues from the same step. Pending handoffs sit at the top of Today's focus.

## Run

Node.js 22 or newer.

```bash
npm install && npm run dev
```

Open http://localhost:3000. The database is created at `data/acc.sqlite`.

## Configure

Copy `.env.example` to `.env`. Restart after you change it. The routine runs only when VB opens ACC or taps Find more / Refresh comments. See `scripts/network5/README.md` for the POST. With `ACC_ROUTINE_WEBHOOK_URL` or `ACC_ROUTINE_WEBHOOK_KEY` blank, ACC sends nothing and says so on the page. Every feature still works with the keys left blank: type the check-in, paste posts and replies, and write the drafts yourself. The sidebar says when AI or X is off.

### AI

`ACC_AI_BASE_URL`, `ACC_AI_API_KEY`, and `ACC_AI_MODEL` are an OpenAI-compatible chat endpoint. Drafts, the check-in extract, and the memory chat use it. With no key, ACC stays in manual mode and only uses what is already saved.

## How ACC thinks

Four layers, and nothing from the open web:

1. Your words: check-ins, decisions, learnings, and the difference between a draft and what you actually posted.
2. Connected knowledge: the Notion allowlist, pasted pages, and past posts.
3. Your X activity, read only: posts and the results you logged, replies, mentions, and people.
4. A shared method library built from the influences picked in onboarding. It uses public posts only: formats, topics, and principles. Dan Koe is included when he is picked, from that public pattern, never from a paid or private page. With no picked influence, the layer is ACC's own method. The code lives in `lib/method.ts`.

### Notion

`ACC_NOTION_TOKEN` is an integration token that can read the allowlisted pages. Settings starts with:

- the founder voice page
- Strategy Brain
- the Publishing Calendar (`e79feee055c848f88d1d368e079bda9b`)
- Dan Koe Writing Intelligence

Add more page or database ids there when you want them, including transcript pages. With no token, paste a page in Settings. Post slots are the five IST times (7:30–8:30, 10:30, 13:00, 17:00, 19:00). When a token is set, ACC reads and writes those calendar rows. Local slots are the fallback.

### X

`ACC_X_BEARER_TOKEN` is for recent search on Discover.

Connect X in Settings for read-only user context: mentions, your stats. The app requests `tweet.read`, `users.read`, and `offline.access`. It will not store a token that comes back with a write scope.

`ACC_X_CLIENT_ID` and `ACC_X_CLIENT_SECRET` are the OAuth app. Set the redirect to `ACC_X_REDIRECT_URI` (default `http://127.0.0.1:3000/api/x/callback`).

Settings has a monthly spend cap. The default is $5. ACC counts a search as $0.10 and a read as $0.05 locally, and stops calling X when the next call would pass the cap. Set the cap to $0 to block X calls. Pasting still works.

## Daily loop

1. **Today** — Speak to me, or Type to me. ACC greets from its own log. Empty sections stay hidden. Opening the app is counted.
2. **First run** — eight skippable steps, replayed from Settings. A direction, not a diagnosis. Pace is a preference, not a quota.
3. **Ready posts** — Get 5 new posts. Each card can be edited, posted through an X intent, or dismissed. ACC does not schedule.
4. **Discover** — niche posts to join. Reply on X opens a prefilled reply (`in_reply_to`). I sent it saves the person.
5. **Replies** — mentions you have not answered, pulled read-only or pasted.
6. **People** — history, follow-ups, and a warm flag when someone replies more than once, DMs, or asks about the build.

Voice rules are seeded from the founder voice page: no "isn't X, it's Y" flips, plain openers, concrete building detail, one-line fragments with blank-line stanzas, and "Anyone else?" only sometimes. Each Post or Reply stores the draft and the text you actually sent.

## Candidates JSON

Find (`/find`) imports a file or pasted JSON. A bare array is also accepted. Missing fields stay empty.

```json
{
  "candidates": [
    {
      "handle": "someone",
      "name": "Someone",
      "post_url": "https://x.com/someone/status/123",
      "post_text": "The pasted post.",
      "why": "Why this person fits."
    }
  ]
}
```

Pasting a post link reads the public oEmbed endpoint, then `https://cdn.syndication.twimg.com/tweet-result` if oEmbed is empty. That is not the paid X API and does not use OAuth.

## Relationship cadence

People picked from Find start Active, in public. Two further public touches are dated three days apart. After the third touch with no engagement, the status is Dormant. A saved engagement starts Day 1 the next day and Day 4 four days later. Day 1 and Day 4 drafts are templates filled only from saved context, unless a Content Writer draft is pasted over them. VB copies the text and opens X himself. A reply moves the person to In Conversation. The newsletter invite appears only after "conversation touched a newsletter topic" is on. Themes and the Beehiiv link live in Settings and start empty. Opt-out stops reminders immediately. No reply after both Day 1 and Day 4 are marked sent sets Dormant, and no invite goes out.

## Reply guy feed

Reply guy rewrites `data/import/feed/reply_guy_contacts.json` as a full snapshot. On this machine that is `C:\Users\Vaibhav\ACC\data\import\feed\reply_guy_contacts.json`. The file is gitignored. ACC syncs it on startup, from Settings, from a file watcher during `npm run dev`, and from:

```bash
npm run sync:people
```

The laptop also pulls branch `acc-sync` on startup and every 10 minutes. While People is open it pulls again every 5 minutes, and on focus when the last pull is older than that. An unchanged feed file is left as it is. That branch holds `feed/reply_guy_contacts.json`, which is imported through the same path. `data/import/feed/reply_guy_contacts.json` is the fallback. Taps on I replied, They replied, Opt-out, Skip, and the DM buttons go to `data/sync-outbox.jsonl`, then to `sync/events/` on `acc-sync`. `npm run sync:pull` and `npm run sync:push` run those two directions. Settings shows the last times and the outbox count.

The log is append-only. `action` is `vb_replied`, `they_replied`, `opt_out`, `vb_dm`, `they_replied_dm`, `vb_sent_invite`, `skip`, or `undo`. `vb_sent_invite` means VB sent the newsletter invite: `stage_before` is `sell_due` and `stage_after` is `invited`. A local `vb_sent_invite` keeps that person out of Newsletter invite due even if a later feed still says `sell_due`. Undo does not edit or delete an earlier line. If the original tap is still in the outbox, ACC drops that line. If it was already pushed, ACC appends one compensating line:

```json
{"event_id":"new-id","handle":"someone","x_user_id":"123","action":"undo","undoes_event_id":"original-id","at":"2026-11-16T08:20:00+05:30","acc_commit":"ca8d79c"}
```

`undoes_event_id` is the `event_id` of the tap that no longer counts. A second undo of the same tap writes nothing. Every ACC reader treats an undone event as if it never happened: the person returns to the queue they were in, and the cadence stage returns to the stage from before the tap. Reply guy should ignore an event once a later line undoes it.

The Ledger page tracks subscribe links. Beehiiv needs `BEEHIIV_API_KEY` and `BEEHIIV_PUBLICATION_ID` in `.env.local`. With no key the page says to add the key and still shows the 16 Nov 2026 baseline. ACC does not invent a live count. `GET /api/beehiiv/health` is a read-only check: it returns `ok`, `publication_id`, `active_subscribers`, `fetched_subscriptions`, `with_utm`, and `error` when the call failed. It does not return the key or any subscriber email.

Day 1 reads `dm_brain`. The shape, the gates, and the events `vb_no_dm`, `vb_remind_later`, and `dm_self_rating` are in `docs/feed-fields.md`. Older `profile`, `fit`, and `dm_drafts_by_option` fields still import. The Day 1 screen does not render them, and Day 1 copy never includes a subscribe link. Day 4 and Day 7 are review dates.

Day 1 and Day 4 cards read `dm_context` (`why_dm`, `what_to_send`, `history`) and `dm_drafts.day1` / `day4` when Reply guy sends them. A draft list item keeps its `label` (`V1 · angle`). A missing label is shown as `V1`. Suggestion drafts accept `url` or `intent_url`; the reply link is built from the numeric tweet id, and a compose link without a numeric `in_reply_to` is not opened.

Pass another path after `--` when needed. People match on `x_user_id` when it is present, otherwise on the lowercased handle. New people stay Engaging until both sides have one exchange. Then Day 1 is the next day. Opt-Out and Dormant people are not put back into the cadence.

`next_draft` is optional. An object has `kind` (`public_reply` or `dm`), `text`, `reply_to_url`, `reply_to_tweet_id`, `drafted_at`, and `drafted_by` (`reply_guy` or `content_writer`). A public reply needs the post URL and the tweet id. A DM can leave both empty. A plain string is read as a public reply on the latest them-side exchange link. `suggestions[].drafts[]` are extra replies, each with `text` and `intent_url`. People shows `next_draft` first, then those drafts, each with its own Reply on X link, using `intent_url` as written. Starters stay collapsed, and only when there are no drafts. The person hash includes `next_draft` and `suggestions`. A re-sync applies those drafts even when the rest of the row is unchanged. A later `next_draft` replaces the previous one when `drafted_at` is newer and it has not been marked used. Used drafts stay used.

```json
{
  "generated_at": "2026-11-15T10:31:00+05:30",
  "source": "reply_guy",
  "people": [
    {
      "handle": "@someone",
      "display_name": "Someone",
      "profile_url": "https://x.com/someone",
      "x_user_id": "",
      "stage": "regular",
      "first_contact_date": "2026-11-15",
      "links": ["https://x.com/someone/status/1"],
      "exchanges": [
        {"date": "2026-11-15T09:00:00+05:30", "side": "vb", "type": "reply_by_vb", "link": "https://x.com/VaibhavCreates/status/2", "note": ""},
        {"date": "2026-11-15T09:05:00+05:30", "side": "them", "type": "they_replied_to_vb", "link": "https://x.com/someone/status/1", "note": ""}
      ],
      "last_reply_by": "them",
      "last_reply_at": "2026-11-15T09:05:00+05:30",
      "dm_happened": false,
      "notes": "",
      "next_draft": {
        "kind": "public_reply",
        "text": "The invoicing page is the part I would keep.",
        "reply_to_url": "https://x.com/someone/status/1",
        "reply_to_tweet_id": "1",
        "drafted_at": "2026-11-15T10:40:00+05:30",
        "drafted_by": "reply_guy"
      }
    }
  ]
}
```

## Import people

`npm run import:people` reads `data/import/reply_guy_people.json`. Pass another path after `--` when the file lives somewhere else. Settings has the same import as a button. A second run updates missing ids and new exchanges, and leaves status, notes, and drafts as they are.

## Test

```bash
npm test
```

Tests use a temporary database and never call X, Notion, or a model provider.
