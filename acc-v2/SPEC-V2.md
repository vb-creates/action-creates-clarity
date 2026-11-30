# ACC v2: from tracker to power tool

v1 (described in `SPEC.md`) works but makes the user do the work: hunt for posts, paste one
link at a time, click through big cards. v2 makes ACC **find the work, rank it, and let the
user fly through it from the keyboard**, and shows what is actually working.

Read `SPEC.md` first for the ground rules; they all still apply (ACC never sends anything,
`node:sqlite`, server actions end with `revalidatePath("/", "layout")`, no edits to files you
do not own, do not run `next dev` / `next build`, clean code). Differences in v2 are below.

## What is already done (integrator)

- `app/globals.css` — **rewritten as a dense design system.** Read it before writing any
  markup. Base 14px, small radii, 32px buttons. New classes: `.page` (wide page, max 1320px,
  the default for working screens), `.narrow` (forms), `.page-head`, `.split` + `.split-pane`
  (list left, sticky detail right), `.list` + `.list-item[aria-current="true"]`, `.kbd`,
  `.count`, `.score` / `.score-high` / `.score-mid`, `.kpi-grid` / `.kpi`, `.segmented`,
  `.card-flush` + `.card-head`, `.table` with `.r` for numbers, `.clamp-2/3`, `.truncate`,
  `.toast`, `.grid-2/3`, `.avatar-sm/lg`, `.pill-blue`, `.banner-info`.
- `components/shell.tsx` — rail with live counts (Queue, Discover, People, Write, Insights,
  Settings), sticky top bar with a ⌘K search button and an "Add person" button (`N`).
  The shell no longer wraps pages in a column: **every page wraps itself** in
  `<div className="page">` or `<div className="narrow">`.
- `components/hotkeys.tsx` — global shortcuts. **To make something keyboard-driven, put
  `data-hotkey="<key>"` on it**: pressing the key clicks it (or focuses it, if it is a field).
  If several elements share a key, the one inside an element with
  `data-hotkey-scope="active"` wins, then the first visible one. `data-hotkey="mod+enter"`
  fires even while typing. `G` + letter navigates; `/` and ⌘K open search; `?` shows help.
  Shared key map (use these, do not invent others for the same meaning):

  | Key | Meaning |
  | --- | --- |
  | `j` / `k` | next / previous item in a list (put them on the Next/Previous links) |
  | `o` | open on X with the text ready (the primary "Reply on X" / "Copy and open DMs" / "Post on X") |
  | `mod+enter` | same as `o`, from inside the text box |
  | `d` | I sent it / I posted it |
  | `x` | skip / dismiss |
  | `a` | accept a found post |
  | `r` | they replied |
  | `m` | they replied in DMs |
  | `c` | use the next draft option |
  | `e` | focus the text box (put `data-hotkey="e"` on the textarea) |
  | `u` | undo |
  | `n` | add person (already in the top bar) |

  Show the key on the button with `<span className="kbd">D</span>` after the label.
- `components/command-palette.tsx` + `app/api/search/route.ts` — ⌘K people search and commands.
- `lib/nav.ts` — counts for the rail. It imports `countCandidates` from `lib/discover.ts`.
- `lib/types.ts` — **added** `Candidate`, `CandidateStatus`, `DiscoverySettings`,
  `DEFAULT_DISCOVERY`, `Kpis`, `Breakdown`. Do not edit `lib/types.ts`; if you need a local
  type, define it in your own file.

## Who owns what in v2

| Owner | Files |
| --- | --- |
| integrator | everything listed above, `app/settings/**`, `app/onboarding/**`, `components/setup/**`, `README.md`, `SPEC*.md` |
| discover | `lib/xsearch.ts`, `lib/discover.ts`, the new table in `lib/db.ts` (add only; do not change existing tables), `tests/discover.test.ts`, `app/discover/**`, `components/discover/**` |
| queue | `app/page.tsx`, `components/queue/**` |
| people | `components/person-card.tsx`, `components/people/**`, `app/people/**` |
| insights | `lib/insights.ts`, `tests/insights.test.ts`, `app/insights/**`, `app/results/**`, `app/write/**`, `components/write/**`, `components/journal-box.tsx`, `components/post-card.tsx` |

Existing lib files (`store`, `cadence`, `today`, `stats`, `drafts`, `ai`, `xpost`, `links`,
`dates`, `db`) keep their signatures. Read them; call them; do not change them (except the
discover owner adding a table to `db.ts`).

## discover

Goal: ACC finds posts worth replying to, ranks them, and the user accepts or dismisses each
with one key. Two ways in: **scan** (X API) and **bulk paste** (no key needed).

### `lib/xsearch.ts` — X API v2 recent search

```ts
export function xSearchStatus(): { on: boolean };       // on when X_BEARER_TOKEN is set
export async function searchRecent(query: string, max: number): Promise<FoundPost[]>;  // never throws; [] on any failure
export function setXSearchForTests(fake: ((query: string, max: number) => Promise<FoundPost[]>) | null): void;
```

`FoundPost` (export it) = everything in `Candidate` that comes from X: tweetId, url, text,
handle, name, xUserId, avatarUrl, followers, likes, replies, reposts, postedAt.

Request: `GET https://api.x.com/2/tweets/search/recent` with header
`Authorization: Bearer ${X_BEARER_TOKEN}` and params `query`, `max_results` (10–100),
`tweet.fields=created_at,public_metrics,author_id,lang`, `expansions=author_id`,
`user.fields=name,username,profile_image_url,public_metrics`. Response: `data[]` with `id`,
`text`, `author_id`, `created_at`, `public_metrics.{like_count,reply_count,retweet_count}`;
`includes.users[]` with `id`, `name`, `username`, `profile_image_url`,
`public_metrics.followers_count`. 10 second timeout. Log one short line on failure (status
only, never the token).

### `lib/discover.ts`

```ts
export function getDiscoverySettings(db?): DiscoverySettings;            // settings key "discovery", merged over DEFAULT_DISCOVERY
export function saveDiscoverySettings(patch: Partial<DiscoverySettings>, db?): DiscoverySettings;
export function buildQuery(topic: string, settings: DiscoverySettings): string;
  // e.g. `"SaaS pricing" lang:en -is:retweet -is:reply -giveaway`; quote multi-word topics
export function scoreCandidate(post: FoundPost, profile: Profile, settings: DiscoverySettings, now: Date): { score: number; reasons: string[] } | null;
  // pure. null = filtered out (too big/small an author, too few likes, excluded word, the user's own handle).
  // Score 0..100 from: freshness (best under 6 h, fading by 48 h), conversation room
  // (some replies but not hundreds), author size sweet spot (between min and max,
  // best around 1k-10k), topic match strength, engagement. Reasons are short plain
  // phrases, best first, at most 3: "Posted 2 h ago", "4.2k followers", "12 replies so far".
export async function scan(db?): Promise<{ added: number; seen: number; skipped: number }>;
  // one searchRecent per profile topic (max 25 each), score, drop people already in ACC
  // and posts already stored, insert as status "new".
export async function importLinks(text: string, db?): Promise<{ added: number; failed: string[] }>;
  // every post URL found anywhere in the text (newline, comma or space separated);
  // fetchPost each, 3 at a time; insert as candidates with score from scoreCandidate
  // (or 50 with reason "Added by you" when filtered or numbers unknown). Never drops a
  // link the user pasted: failures come back in `failed`.
export function listCandidates(status: CandidateStatus, db?): Candidate[];   // "new": highest score first; else newest first
export function countCandidates(status: CandidateStatus, db?): number;
export async function acceptCandidate(id: number, db?): Promise<number>;    // upsertPerson + addTarget (+ AI reply drafts when on); status "accepted"; returns personId
export function dismissCandidate(id: number, db?): void;
export function clearDismissed(db?): void;
```

### `app/discover/page.tsx`

A triage screen in a `.split`: left, the ranked list of new candidates (avatar, name,
handle, `.score`, two-line clamp of the text, the reasons as small muted text), `j`/`k`
moving selection through `?c=<id>`; right (`.split-pane`, `data-hotkey-scope="active"`), the
selected post in full, the reasons, author stats, and three actions: **Accept** (`a`, primary,
then the next candidate is selected), **Dismiss** (`x`), **Open on X** (`o`). Above the list:
a **Scan now** button (shows `xSearchStatus().on`; when off, one line explaining
`X_BEARER_TOKEN` in `.env` and that bulk paste works without it), a tab row New / Accepted /
Dismissed with counts, and a **Paste links** button that opens the bulk box (also shown when
`?bulk=1`). After a scan or import, show a `.banner` with what happened. Empty state:
explain both ways in, with one-tap X search links per topic (`searchUrl`).

### `components/discover/settings-card.tsx`

`export function DiscoverySettingsCard()` — a server component the integrator mounts on
Settings: the `DiscoverySettings` fields, the X key status, Save. Its server action lives in
`app/discover/actions.ts`.

## queue (`app/page.tsx` — replaces Today)

The home screen, built for speed. `redirect("/onboarding")` when not onboarded (keep).

- Header row (`.page-head`): "Queue", date, and the daily progress (done/total from
  `buildToday()`, a thin `.progress`, the replies/DMs/post split, streak pill).
- `.split`: left a `.card-flush` list grouped under section titles: **Replied to you**
  (`plan.hot`), **Replies** (`plan.replyItems`), **DMs and asks** (`plan.dmItems`); each
  `.list-item` shows avatar, name, handle, what is next in a few words, and how overdue.
  Selection via `?p=<personId>`; default is the first item. `j`/`k` links go to the next and
  previous item. Right: `.split-pane` with `data-hotkey-scope="active"` rendering
  `<PersonCard person={…} profile={…} />` for the selected person.
- When the selected person leaves the queue after an action, the page shows the next one
  (selection falls back to the item that is now at the same index).
- Under the list: "Found for you" — the top 3 `listCandidates("new")` as compact rows linking
  to `/discover?c=<id>`, with the count and a link to Discover.
- Also a compact "Your post today" block: `PostCard` for `plan.postDraft`, or `JournalBox`,
  or "You posted today".
- Empty queue: say so in one line and offer Discover (with its count) and Add person.

## people

Restyle and extend for density and speed. Keep every v1 behaviour and action.

- `components/person-card.tsx` (`PersonCard({ person, profile })`): compact. Header row
  (avatar, name, handle, stage pill, "added 3 d ago", last activity). The step body as in v1.
  **Add the shared `data-hotkey` keys** to every action: the primary open-on-X link (`o`),
  the textarea (`e`, and `mod+enter` on the primary link too), I sent it (`d`), Skip (`x`),
  They replied (`r`), They replied in DMs (`m`), next draft (`c`, cycles AI drafts or
  starters into the box), Undo (`u`), and show the `.kbd` hint on each button. Draft
  choices become a compact row of numbered chips instead of tall buttons.
- `app/people/page.tsx`: `.page`. Header with the compact add form (one input + Add; the
  input has `autoFocus` when `?add=1`), a search input (`?q=`), and a `.segmented` switch
  **Table | Board** (`?view=`).
  - **Table** (default): `.table` of everyone with columns Person, Stage, Next step, Due,
    Touches (replies + DMs), Last activity, Added. Sort by clicking headers (`?sort=`), filter
    by stage tabs with counts (as v1). Rows link to the person.
  - **Board**: one column per stage (New, Replied waiting, Replied back, DM sent, In
    conversation, Asked, Won; Dormant collapsed at the end), each with a count and compact
    person cards (avatar, name, next step, due). Horizontal scroll on small screens.
- `app/people/[id]/page.tsx`: `.page` with `.grid-2`-like layout: left the `PersonCard` and
  the timeline; right a facts card (added, first reply, they replied after N days, touches,
  DMs, last activity), the note, the open posts, and danger actions.
- Bulk add moves to Discover; the add form here stays single-link.

## insights

### `lib/insights.ts`

```ts
export function kpis(db?): Kpis;
export function byReplyLength(db?): Breakdown[];   // your public replies bucketed: under 80, 80-160, 160-240, over 240 chars; hit = that person replied back after it
export function byDraftUse(db?): Breakdown[];      // "Sent as drafted", "Edited the draft", "Wrote my own" (draftText empty); hit = replied back
export function byWeekday(db?): Breakdown[];       // Mon..Sun of your replies; hit = replied back
export function byHour(db?): Breakdown[];          // 4 buckets: Morning 5-12, Afternoon 12-17, Evening 17-22, Night; hit = replied back
export function topPeople(limit?: number, db?): { person: PersonView; touches: number; theirReplies: number }[];
export function dailyActivity(days?: number, today?: string, db?): { day: string; actions: number }[];  // default 56, oldest first
```

"Replied back after a reply" means a `they_replied` or `they_dmed` event for that person
after that `i_replied` and before the next `i_replied`. Rates are null with fewer than 3
in `total`. Tests with an in-memory database.

### `app/insights/page.tsx` (and `app/results/page.tsx` becomes `redirect("/insights")`)

`.page`: header with the goal in words; a `.kpi-grid` (Reply-back rate, DM reply rate, Win
rate, Days to a win, Active conversations, Wins); a `.grid-2` with the funnel (from
`funnel()`, as v1) and a GitHub-style activity grid of `dailyActivity()` (8 weeks × 7 days of
small squares shaded by count, pure CSS, with a legend); "What works" — the four breakdowns
as small `.table`s with a thin bar per row and the rate, best row marked; then the weekly
table (`weeklyStats()`) and top people. Honest empty states; never invent numbers; show
"Not enough data yet" where a rate is null.

### Write (`app/write/**`, `components/write/**`, `journal-box.tsx`, `post-card.tsx`)

Restyle to the dense system: `.page` with `.grid-2`: left the journal box and open drafts;
right recently posted (with a link to each on X) and recent notes. Add hotkeys to the post
card: open on X (`o`, `mod+enter`), I posted it (`d`), Dismiss (`x`), next draft (`c`) where
it has options, and `e` on the textarea. Keep every v1 behaviour.
