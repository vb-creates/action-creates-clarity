# ACC — Action Creates Clarity

ACC is a local networking partner for solo builders and creators who find customers on X. It helps you join the right conversations, reply in your own voice, and remember every person until a customer conversation starts.

Most X tools help you write and schedule posts. ACC is for the part that actually gets customers: finding conversations, replying well, and not losing the thread.

You copy every reply, post, and DM and publish it yourself. ACC never posts, replies, or sends messages.

## Run

Node.js 22 or newer.

```bash
npm install && npm run dev
```

Open http://localhost:3000. A fresh database is created at `data/acc.sqlite` the first time you use the app.

## Configure

Copy `.env.example` to `.env`. Restart after you change it.

### X search

`ACC_X_BEARER_TOKEN` is an [X API v2](https://developer.x.com/en/docs/twitter-api/tweets/search/introduction) bearer token that can use recent search. Discover turns your niche keywords into a query and pulls recent posts.

Leave the token blank and paste a post URL plus its text. The rest of the app works the same.

### AI drafts

ACC calls an OpenAI-compatible chat completions API:

- `ACC_AI_BASE_URL` — default `https://api.openai.com/v1`
- `ACC_AI_API_KEY`
- `ACC_AI_MODEL` — default `gpt-4o-mini`

Any host that accepts `POST {base}/chat/completions` with a bearer key will do (OpenAI, OpenRouter, a local model, and so on).

Leave the key blank for manual mode. You still track conversations, people, and follow-ups. The app says clearly when drafts are off.

## Daily loop

1. **Setup** — who you help, the problem you solve, niche keywords, and your voice, plus a few example posts.
2. **Discover** — pull from X, or paste a post. Each one shows the author, text, link, and why it is relevant.
3. **Reply** — draft two or three short replies, edit, copy, open the post, then mark replied.
4. **People** — that person is saved with the reply on their timeline, notes, tags, a status, and a follow-up date. A follow-up DM can be drafted for you to copy.
5. **Today** — conversations still to join, follow-ups due this week, and post ideas from those conversations. Draft a post, copy it, and mark it published with the URL.

## Test

```bash
npm test
```

Tests use a temporary database and never call X or a model provider.

To run a production build later: `npm run build && npm start`. Keep the `data/` directory on a persistent disk.
