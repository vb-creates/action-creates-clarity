# ACC build contract

ACC ("Action Creates Clarity") helps one person grow on X through real conversations.
It finds nothing by itself and sends nothing by itself: the user pastes a post link, ACC
drafts a reply in the user's voice, opens X with the text ready, and the user presses Send.
ACC then tracks each relationship from first reply to the user's goal (newsletter signup,
client call, product signup, and so on).

Several people are building this at the same time. This file is the contract between them.
**Write only the files you own. Use the exact names and signatures below.**

## Ground rules

- Next.js 15 App Router, React 19, TypeScript strict, import alias `@/…`.
- Storage is Node's built-in `node:sqlite` (synchronous). No other database package.
- Pages are server components with `export const dynamic = "force-dynamic";`.
- Mutations are server actions (`"use server"`). Every action ends with
  `revalidatePath("/", "layout")`. Redirect only where this file says so.
- Client components (`"use client"`) only where the browser is needed (clipboard, live
  character count, opening a link after saving). Keep them small.
- Shared types and constants live in `lib/types.ts` (already written, read it first).
  Link builders live in `lib/links.ts` (already written).
- Styles: use the classes in `app/globals.css` (already written, read it first). If a page
  needs more, add a small CSS file next to it with a 2-letter class prefix and import it
  from that page. Do not edit `globals.css`.
- Nothing is hardcoded for any one user. Everything personal comes from `Profile`.
- ACC never posts, replies or DMs. It only builds links that open X.
- **Clean and neat.** Interface: one column, short plain sentences, one primary button per
  card, no emoji, no jargon, generous spacing, works at 375px wide. Code: small functions,
  clear names, no dead code, no TODOs, comments only where the why is not obvious.
- Timestamps are ISO strings (`new Date().toISOString()`). A "day" is the local date
  `YYYY-MM-DD` from `lib/dates.ts`.
- Do not run `next dev` or `next build` (others are writing files; the integrator runs
  those). You may run `npx tsc --noEmit` and ignore errors in files you do not own, and
  your own tests with `node scripts/run.js tsx --test tests/<name>.test.ts`.
- Tests use a temporary or in-memory database and never touch the network.

## Who owns what

| Owner | Files |
| --- | --- |
| integrator (done or in progress) | `package.json`, configs, `lib/types.ts`, `lib/links.ts`, `app/globals.css`, `app/layout.tsx`, `components/shell.tsx`, `components/copy-button.tsx`, `app/page.tsx` (Today), `README.md` |
| lib-core | `lib/dates.ts`, `lib/db.ts`, `lib/cadence.ts`, `lib/store.ts`, `lib/today.ts`, `lib/stats.ts`, `tests/cadence.test.ts`, `tests/store.test.ts`, `tests/today.test.ts` |
| lib-io | `lib/xpost.ts`, `lib/ai.ts`, `lib/drafts.ts`, `tests/xpost.test.ts`, `tests/drafts.test.ts` |
| ui-people | `app/people/**`, `components/person-card.tsx`, `components/people/**` |
| ui-write | `app/write/**`, `app/results/**`, `components/post-card.tsx`, `components/journal-box.tsx`, `components/write/**` |
| ui-setup | `app/onboarding/**`, `app/settings/**`, `components/setup/**` |

## lib-core

### `lib/dates.ts`

```ts
export function localDay(d?: Date | string): string;          // "YYYY-MM-DD" in local time
export function addDays(day: string, n: number): string;      // day + n days
export function daysBetween(a: string, b: string): number;    // b - a in whole days
export function weekStart(day: string): string;               // Monday of that week
export function nowIso(): string;
```

### `lib/db.ts`

```ts
import type { DatabaseSync } from "node:sqlite";
export type DB = DatabaseSync;
export function getDb(): DB;                 // file from ACC_DB_PATH, else data/acc.sqlite; cached on globalThis
export function openDatabase(file: string): DB;  // ":memory:" allowed; creates tables; WAL for files
```

Tables: `settings(key, value)`, `voice_samples`, `people` (unique lower(handle)),
`targets`, `events`, `journal`, `my_posts`. Foreign keys on, cascade delete from people.

### `lib/cadence.ts` — pure, no database

```ts
export function deriveState(events: PersonEvent[], hasOpenTarget: boolean, today: string): PersonState;
export function isDue(state: PersonState, today: string): boolean;
```

Rules. Only events after the last `revived` count, except `opted_out`, which always wins.
`note` events never change state. Check in this order:

1. any `opted_out` → stage `opted_out`, next `none`.
2. `won` → stage `won`, next `none`.
3. `ask_sent` → stage `asked`. Until 14 days after the ask: next `wait`, due = ask day + 14.
   After that → stage `dormant`, next `none`.
4. `they_dmed` → stage `in_dms`. With `topic_touched`: next `ask`, due = today.
   Without: next `chat`, due = null.
5. one or more `dm_sent` → stage `dm_sent`.
   One DM: next `dm2`, due = first DM day + 4.
   Two or more: until last DM day + 4, next `wait` (due = that day); after → `dormant`.
6. `they_replied` → stage `talking`, next `dm1`, due = day of the first `they_replied` + 1.
7. one or more `i_replied` → stage `engaging`.
   Fewer than 3: next `reply` when `hasOpenTarget` else `find_post`, due = last reply day + 3.
   Three or more: until last reply day + 3, next `wait`; after → `dormant`.
8. otherwise → stage `new`, next `reply` when `hasOpenTarget` else `find_post`, due = today.

`isDue` is true when `next` is `reply`, `find_post`, `dm1`, `dm2` or `ask` and `due <= today`.
`reason` is one plain sentence, e.g. "Reply to their post.", "Send the first DM tomorrow.",
"Waiting for a reply. Follow up on 4 Dec.", "No reply after three tries.".

### `lib/store.ts` — every read and write. All functions take an optional last `db: DB = getDb()`.

```ts
// profile
export function getProfile(): Profile;                         // DEFAULT_PROFILE when unset
export function saveProfile(patch: Partial<Profile>): Profile;

// voice
export function listVoiceSamples(limit?: number): VoiceSample[];   // newest first, default 200
export function addVoiceSample(text: string, source: VoiceSource): void; // trims; skips empty and exact duplicates
export function deleteVoiceSample(id: number): void;

// people
export function upsertPerson(input: { handle: string; name?: string; xUserId?: string; avatarUrl?: string; note?: string }): Person;
  // matches on handle, case-insensitive, ignoring "@". New person also gets an `added` event.
  // Existing person: fills in fields that are empty, never overwrites.
export function getPerson(id: number, today?: string): PersonView | null;
export function listPeople(today?: string): PersonView[];          // newest activity first
export function updatePersonNote(id: number, note: string): void;
export function deletePerson(id: number): void;

// targets (their posts)
export function addTarget(personId: number, post: { url: string; tweetId: string; text: string }): Target;
  // same tweetId for the same person returns the existing row
export function getTarget(id: number): Target | null;
export function saveTargetDraft(id: number, draft: string): void;
export function saveTargetAiDrafts(id: number, drafts: string[]): void;  // also sets draft to drafts[0] when draft is empty
export function setTargetStatus(id: number, status: TargetStatus): void;

// events
export function addEvent(personId: number, kind: EventKind, fields?: { text?: string; draftText?: string; url?: string; at?: string }): PersonEvent;
export function listEvents(personId: number): PersonEvent[];        // oldest first
export function listAllEvents(): PersonEvent[];                     // oldest first
export function undoLastEvent(personId: number): PersonEvent | null;
  // removes the newest event that is not `added` or `note`. If it was `i_replied`,
  // the newest `replied` target of that person goes back to `open`.

// journal and the user's own posts
export function addJournal(text: string): JournalEntry;
export function listJournal(limit?: number): JournalEntry[];        // newest first
export function addMyPost(input: { draftText: string; journalId?: number | null }): MyPost;  // text starts equal to draftText
export function getMyPost(id: number): MyPost | null;
export function updateMyPostText(id: number, text: string): void;
export function markMyPostPosted(id: number, input: { text: string; url?: string }): void;   // also adds a `sent_post` voice sample
export function dismissMyPost(id: number): void;
export function listMyPosts(status?: MyPostStatus): MyPost[];       // newest first

// data
export function exportAll(): Record<string, unknown>;               // every table as arrays
export function resetAll(): void;                                   // empties every table
```

### `lib/today.ts`

```ts
export function buildToday(today?: string): TodayPlan;
```

`done` counts today's events: `i_replied` → replies; `dm_sent` + `ask_sent` → dms; posts
marked posted today → posts. `hot` = people in stage `talking` whose `dm1` is not due yet
(they replied; worth a public reply back today). `replyItems` = due `reply`/`find_post`,
`reply` before `find_post`, then oldest due first, capped at `budget.replies - done.replies`
(min 0). `dmItems` = due `ask`, `dm1`, `dm2` in that order, capped the same way.
`streak` counts back from today (or yesterday when today has no action yet).

### `lib/stats.ts`

```ts
export function weeklyStats(weeks?: number, today?: string): WeekRow[];  // default 6, newest week first, zero rows included
export function funnel(): Funnel;
```

## lib-io

### `lib/xpost.ts`

```ts
export function parsePostUrl(input: string): { handle: string; tweetId: string } | null;
  // x.com, twitter.com, mobile., www., with or without query string or trailing path
export async function fetchPost(input: string): Promise<FetchedPost | null>;
```

`fetchPost` tries `https://cdn.syndication.twimg.com/tweet-result?id=<id>&token=<t>&lang=en`
first, where `t = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "")`.
The JSON has `text`, `id_str`, `user.screen_name`, `user.name`, `user.id_str`,
`user.profile_image_url_https` (verified working). If that fails, try
`https://publish.twitter.com/oembed?url=<url>&omit_script=1` and read the text out of the
`html` blockquote (`author_name`, `author_url` give the name and handle). Returns null when
both fail. 8 second timeout each. Never throws.

### `lib/ai.ts` — Claude through the official `@anthropic-ai/sdk` (installed, v1.14)

```ts
export function aiStatus(): { on: boolean; model: string };
  // on when ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN is set. model = ACC_AI_MODEL or "claude-opus-5-5".
export async function generateList(input: { system: string; prompt: string; count: number }): Promise<string[]>;
  // returns `count` short texts, or [] when AI is off or the call fails. Never throws.
export function setAiForTests(fake: ((input: { system: string; prompt: string; count: number }) => Promise<string[]>) | null): void;
```

### `lib/drafts.ts`

```ts
export async function draftReplies(input: { profile: Profile; samples: VoiceSample[]; post: { text: string; handle: string; name: string }; history: PersonEvent[] }): Promise<string[]>; // 3 options
export async function draftDm(input: { profile: Profile; samples: VoiceSample[]; person: { handle: string; name: string; note: string }; history: PersonEvent[]; kind: "dm1" | "dm2" | "ask" }): Promise<string[]>; // 2 options
export async function draftPosts(input: { profile: Profile; samples: VoiceSample[]; journal: string }): Promise<string[]>; // 3 options
export function starters(kind: "reply" | "dm1" | "dm2" | "ask" | "post"): string[];
  // 3 short sentence openers for manual mode, e.g. "What stood out to me was "
```

Drafts sound like the voice samples (up to 12 newest), respect `profile.voiceNotes`, stay
on `profile.topics`, never pitch or include a link in a reply or first DM, and only the
`ask` draft may mention `profile.goalLink`. Replies ≤ 240 characters, posts ≤ 280.

## ui-people

- `components/person-card.tsx` — `export function PersonCard({ person, profile }: { person: PersonView; profile: Profile })`.
  A server component: the one card that shows a person and their next step. It is used on
  Today and on People, so it must stand alone. By `person.state.next`:
  - `reply`: their post (`.quote`), a reply box with the saved draft, AI draft choices or
    `starters("reply")` when AI is off, primary button **Reply on X** (saves the text, then
    opens `replyIntent`), then **I sent it** (records `i_replied` with text and draftText,
    marks the target `replied`, adds a `sent_reply` voice sample) and **Skip** (target `skipped`).
  - `find_post`: "Find a recent post by @handle" with a button to their profile and a
    field to paste the post link.
  - `dm1` / `dm2` / `ask`: DM box with drafts, **Copy and open DMs** (`dmLink`), then
    **I sent it** (`dm_sent` or `ask_sent`, plus a `sent_dm` voice sample).
  - `chat`: "You are talking in DMs." with **We talked about my topic** (`topic_touched`).
  - `wait` / `none`: the `reason` line only.
  Small secondary actions where they make sense: **They replied** (`they_replied`),
  **They replied in DMs** (`they_dmed`), goal `wonLabel` (`won`), **Opt out**, **Undo**.
- `app/people/actions.ts` — the server actions for all of the above, plus
  `addPersonFromLink(formData)` (field `url`, optional `note`): `fetchPost` → `upsertPerson`
  → `addTarget` → AI reply drafts when on → `redirect("/people/<id>")`. When the lookup
  fails, redirect to `/people?add=manual&url=…` where the user types the handle and pastes
  the post text.
- `app/people/page.tsx` — add box at the top, then stage tabs (`?stage=`): Due, New,
  Replied, In conversation, Asked, Won, Dormant, All. A compact list of people; each row
  links to the detail page. Also a "Find people" block: one button per `profile.topics`
  entry opening `searchUrl(topic)`.
- `app/people/[id]/page.tsx` — the `PersonCard`, a note field, the full timeline (each event with
  date and text), revive (for dormant), delete (with a confirm).

## ui-write

- `components/journal-box.tsx` — `export function JournalBox()`: one textarea, "What did
  you do, notice or learn today?", button **Save**. Saving adds a journal entry and makes
  post drafts from it (`draftPosts` when AI is on, else one draft equal to the entry).
- `components/post-card.tsx` — `export function PostCard({ post }: { post: MyPost })`: an
  editable draft with a live count against 280, **Post on X** (saves, opens `postIntent`),
  **I posted it** (optional link field; `markMyPostPosted`), **Dismiss**.
- `app/write/actions.ts`, `app/write/page.tsx` — JournalBox, open drafts, a **New blank
  draft** button, then recently posted and recent journal entries.
- `app/results/page.tsx` — the goal in words, a funnel from `funnel()` with the step
  conversion, the `weeklyStats()` table, and the people who reached `won`. Honest empty
  state when there is no data yet.

## ui-setup

- `app/onboarding/page.tsx` + `actions.ts` — one calm page (or short steps), about three
  minutes: name and X handle; goal (`.choice` cards from `GOALS`) with its link and the
  one-line offer; up to five topics; voice (paste 3 to 10 of your own posts, separated by
  a blank line; each becomes an `onboarding` voice sample); time per day (10 / 20 / 30).
  Saving sets `onboarded: true` and redirects to `/`.
- `app/settings/page.tsx` + `actions.ts` — edit all of the above, voice notes, the list of
  voice samples (add, delete), AI status from `aiStatus()` with one line on how to turn it
  on, **Export my data** (JSON download through `app/settings/export/route.ts`), and
  **Delete everything** behind a typed confirmation.
