# ACC — Action Creates Clarity

ACC is VB's local daily check-in for posting and reaching people on X. It remembers what he said, drafts in his voice, and keeps the people and replies that would otherwise get lost.

ACC never posts, replies, or sends DMs. Every Post or Reply button opens an X web intent with the text filled in. VB clicks Post himself.

## Run

Node.js 22 or newer.

```bash
npm install && npm run dev
```

Open http://localhost:3000. The database is created at `data/acc.sqlite`.

## Configure

Copy `.env.example` to `.env`. Restart after you change it. Every feature still works with the keys left blank: type the check-in, paste posts and replies, and write the drafts yourself. The sidebar says when AI or X is off.

### AI

`ACC_AI_BASE_URL`, `ACC_AI_API_KEY`, and `ACC_AI_MODEL` are an OpenAI-compatible chat endpoint. Drafts, the check-in extract, and the memory chat use it. With no key, ACC stays in manual mode and only uses what is already saved.

The chat and the drafts are limited to the daily log, saved knowledge pages, and X activity stored in this app.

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

1. **Today** — Speak to me (browser English speech-to-text) or Type to me. ACC greets from its own log, then saves plans, decisions, wins, misses, topics, and what you learned. Hear this reads the greeting aloud. Four cards: journey, yesterday, what needs attention, today's focus. Opening the app is counted. A memory chat sits at the bottom.
2. **Posts** — five drafts for today's slots. Post opens X with the text filled in. Mark published and enter the results you saw. The next drafts lean on posts that got replies.
3. **Discover** — niche posts to join. Reply on X opens a prefilled reply (`in_reply_to`). I sent it saves the person.
4. **Replies** — mentions you have not answered, pulled read-only or pasted.
5. **People** — history, follow-ups, and a warm flag when someone replies more than once, DMs, or asks about the build.

Voice rules are seeded from the founder voice page: no "isn't X, it's Y" flips, plain openers, concrete building detail, fuller paragraphs, and "Anyone else?" only sometimes. Each Post or Reply stores the draft and the text you actually sent.

## Test

```bash
npm test
```

Tests use a temporary database and never call X, Notion, or a model provider.
