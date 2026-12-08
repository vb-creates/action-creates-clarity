# ACC v2 — Action Creates Clarity

A rebuild of ACC as a fast, keyboard-driven tool for anyone growing on X. It lives in its own
folder next to the existing app, shares nothing with it, and changes nothing in it.

Grow on X through real conversations. ACC drafts the reply in your voice and opens X with
the text ready. **You press Send.** ACC never posts, replies or DMs for you.

It then remembers every person you talk to and tells you, each day, who to reply to, who to
DM, and when to make your ask, until they become what you came to X for: a subscriber, a
client, a user, a collaborator.

## Run it

Needs Node.js 22.5 or newer.

```bash
cd acc-v2
npm install
npm run dev
```

Open http://localhost:3000. First run takes you through a three-minute setup. Everything is
saved in one file on your machine: `acc-v2/data/acc.sqlite`.

## Bring over your old ACC data

If you used the original ACC app (the one in the repo root), copy everything across with one command:

```bash
cd acc-v2
npm run import-old
```

It reads `../data/acc.sqlite`, the old app's database, and brings over:

- people, with notes, photos and X ids
- the full reply and DM history, merged from the old app's tables without double counting
  (two records count as one only when their text agrees; different texts in the same minute stay separate)
- posts still waiting for your reply
- journal entries and daily check-ins, and your published posts
- the text you actually sent, as voice samples for drafts
- your name, topics and voice rules, only where the new profile is still empty

**Opt-outs and blocks become permanent blocks.** Opt-outs (from People, phone taps or the feed),
"do not engage", "never show this person" and "not a fit" all carry over. A blocked account never
comes due, never appears in Discover, cannot be added again, and Undo cannot lift it. Settings lists
every block with its reason.

**Safety.** Before writing anything it saves a full backup of ACC v2 in `data/backups/`. The import
runs as one transaction, so if it fails nothing is written. The old database is opened read-only and
never changed, even while the old app is running. Article projects are not read or copied. Running
the command again adds nothing twice. To undo an import, stop the app and copy the backup over
`data/acc.sqlite`.

To read another copy: `npm run import-old -- path/to/acc.sqlite`.

## See it with real data

```bash
cd acc-v2
npm run demo
```

Loads the app from data already in this repo: the people in
`data/import/reply_guy_people.json` with their real exchanges (VB's replies are read live
from X through the public embed endpoint), and the saved X searches in
`tests/fixtures/network5/2026-11-22/` as Discover results. Dates are shifted so the history
ends yesterday; order and spacing stay real. It replaces whatever is in the database.

## Turn on drafts (optional)

ACC works with no keys at all: you write every reply yourself and ACC does the tracking.

To have Claude write drafts in your voice, copy `.env.example` to `.env`, add an Anthropic
API key as `ANTHROPIC_API_KEY`, and restart. Drafts get better as ACC collects what you
actually send.

## Find people automatically (optional)

**Discover** ranks posts worth replying to: fresh, from accounts in the size sweet spot,
with room in the conversation, on your topics. Two ways in:

- **Scan now** searches X for every topic in your profile. Needs an X API bearer token as
  `X_BEARER_TOKEN` in `.env` (X charges for API reads; check your plan). Filters live in
  Settings → Discovery.
- **Paste links**: drop any number of post links at once, no key needed.

Press `A` to accept a post (it goes to your Queue with a reply ready) or `X` to dismiss it.

## The daily loop

1. **Queue** is the home screen: everyone due today, sized to the time you chose
   (10, 20 or 30 minutes), with the selected person open on the right.
2. Press `C` for a draft, `E` to edit, `O` (or ⌘Enter) to open X with the text ready.
   Send it on X, come back, press `D` for "I sent it". The next person opens.
3. When they answer, press `R` (or `M` for a DM reply). The next day ACC suggests a first DM.
4. Once the DM conversation touches your topic, ACC offers the ask for your goal.
5. **People** shows everyone as a sortable table or a pipeline board.
   **Write** turns a daily note into post drafts.
   **Insights** shows your rates and what works: reply length, edited drafts, day and time.

Press `?` anywhere for every shortcut, and ⌘K to search people or jump anywhere.

## How a relationship moves

| Stage | What happened | What ACC asks next |
| --- | --- | --- |
| New | You saved one of their posts | Reply to it |
| Replied, waiting | You replied in public | Another reply three days later, up to three |
| Replied back | They answered you | First DM the next day |
| DM sent | You sent a DM | One follow-up four days later |
| In conversation | They answered the DM | Keep talking; make the ask once it fits |
| Asked | You made the ask | Wait |
| Won | They did it | Nothing. Well done |
| Dormant | No answer after three replies, two DMs, or two weeks after the ask | Nothing, unless you revive them |
| Opted out | You chose to stop | Nothing, ever |

Every step is something you tapped, so **Undo** always takes the last one back.

## Where things live

- `app/` — the screens: Queue (`page.tsx`), `discover/`, `people/`, `write/`, `insights/`, `settings/`, `onboarding/`
- `components/` — the person card, post card and journal box shared by the screens
- `lib/cadence.ts` — the stage rules above, as one pure function
- `lib/store.ts`, `lib/db.ts` — the SQLite file and every read and write
- `lib/xpost.ts` — reading a public post from a link
- `lib/xsearch.ts`, `lib/discover.ts` — scanning X and ranking found posts
- `lib/insights.ts` — rates and what works
- `lib/import-old.ts` — copying content from the original ACC app
- `components/hotkeys.tsx`, `components/command-palette.tsx` — keyboard shortcuts and ⌘K
- `lib/ai.ts`, `lib/drafts.ts` — Claude drafts
- `lib/links.ts` — the links that open X with text ready
- `SPEC.md`, `SPEC-V2.md` — the contracts the app was built to

## Test

```bash
npm test
```

Tests use an in-memory database and never touch the network.

## Not in this version

- Each person runs their own copy. There are no accounts and nothing is hosted.
- Scanning X needs your own X API key, which X charges for. Without it, paste links.
- ACC cannot see replies or DMs. You tell it with one tap.
