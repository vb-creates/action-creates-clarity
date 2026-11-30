import "./people.css";

import Link from "next/link";
import { addPersonFromLink, addPersonManually } from "@/app/people/actions";
import { daysAgo, dueLabel, nextLabel, touches } from "@/components/people/format";
import { Avatar, StagePill, stageLabel } from "@/components/people/person-bits";
import { SubmitButton } from "@/components/people/submit-button";
import { isDue } from "@/lib/cadence";
import { localDay, shortDay } from "@/lib/dates";
import { searchUrl } from "@/lib/links";
import { getProfile, listPeople } from "@/lib/store";
import { GOALS, type GoalInfo, type NextKind, type PersonView, type Stage } from "@/lib/types";
import { parsePostUrl } from "@/lib/xpost";

export const dynamic = "force-dynamic";

type Query = Record<string, string | string[] | undefined>;

/** Everything the list remembers in the URL. */
interface ListState {
  q: string;
  view: "table" | "board";
  stage: string;
  sort: string;
}

const DEFAULTS: ListState = { q: "", view: "table", stage: "all", sort: "-last" };

interface StageTab {
  key: string;
  label: string;
  /** Stages shown under this tab. Left out for Due and All, which are not tied to stages. */
  stages?: Stage[];
}

const TABS: StageTab[] = [
  { key: "all", label: "All" },
  { key: "due", label: "Due" },
  { key: "new", label: "New", stages: ["new"] },
  { key: "replied", label: "Replied", stages: ["engaging", "talking"] },
  { key: "conversation", label: "In conversation", stages: ["dm_sent", "in_dms"] },
  { key: "asked", label: "Asked", stages: ["asked"] },
  { key: "won", label: "Won", stages: ["won"] },
  { key: "dormant", label: "Dormant", stages: ["dormant", "opted_out"] },
];

const STAGE_ORDER: Stage[] = ["new", "engaging", "talking", "dm_sent", "in_dms", "asked", "won", "dormant", "opted_out"];
const NEXT_ORDER: NextKind[] = ["ask", "dm1", "dm2", "reply", "find_post", "chat", "wait", "none"];

/** Board columns, left to right. The last one starts collapsed. */
const BOARD_STAGES: Stage[] = ["new", "engaging", "talking", "dm_sent", "in_dms", "asked", "won"];
const BOARD_CLOSED: Stage[] = ["dormant", "opted_out"];

type SortValue = string | number | null;

interface Column {
  key: string;
  label: string;
  /** Direction on the first click. */
  firstDesc: boolean;
  numeric?: boolean;
  /** Hidden on phones. */
  wide?: boolean;
  value: (person: PersonView) => SortValue;
}

const COLUMNS: Column[] = [
  { key: "person", label: "Person", firstDesc: false, value: (p) => (p.name || p.handle).toLowerCase() },
  { key: "stage", label: "Stage", firstDesc: false, value: (p) => STAGE_ORDER.indexOf(p.state.stage) },
  { key: "next", label: "Next step", firstDesc: false, value: (p) => NEXT_ORDER.indexOf(p.state.next) },
  { key: "due", label: "Due", firstDesc: false, value: (p) => p.state.due },
  { key: "touches", label: "Touches", firstDesc: true, numeric: true, wide: true, value: (p) => touches(p.state) },
  { key: "last", label: "Last activity", firstDesc: true, wide: true, value: (p) => p.state.lastActivityAt ?? p.createdAt },
  { key: "added", label: "Added", firstDesc: true, wide: true, value: (p) => p.createdAt },
];

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function readState(query: Query): ListState {
  return {
    q: first(query.q).trim(),
    view: first(query.view) === "board" ? "board" : "table",
    stage: TABS.some((tab) => tab.key === first(query.stage)) ? first(query.stage) : DEFAULTS.stage,
    sort: COLUMNS.some((column) => column.key === first(query.sort).replace(/^-/, "")) ? first(query.sort) : DEFAULTS.sort,
  };
}

/** A link to this page with some of the state changed. Defaults stay out of the URL. */
function listHref(state: ListState, patch: Partial<ListState>): string {
  const next = { ...state, ...patch };
  const params = new URLSearchParams();
  for (const key of ["q", "view", "stage", "sort"] as const) {
    if (next[key] && next[key] !== DEFAULTS[key]) params.set(key, next[key]);
  }
  const search = params.toString();
  return search ? `/people?${search}` : "/people";
}

function matches(person: PersonView, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase().replace(/^@/, "");
  return [person.handle, person.name, person.note].some((text) => text.toLowerCase().includes(needle));
}

function inTab(tab: StageTab, person: PersonView, today: string): boolean {
  if (tab.stages) return tab.stages.includes(person.state.stage);
  return tab.key === "all" || isDue(person.state, today);
}

/** Empty values always sort last, whichever the direction. */
function sortPeople(people: PersonView[], sort: string): PersonView[] {
  const desc = sort.startsWith("-");
  const column = COLUMNS.find((c) => c.key === sort.replace(/^-/, "")) ?? COLUMNS[0];
  return [...people].sort((a, b) => {
    const x = column.value(a);
    const y = column.value(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const order = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return desc ? -order : order;
  });
}

export default async function PeoplePage({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  const state = readState(query);
  const profile = getProfile();
  const goal = GOALS[profile.goalKind];
  const today = localDay();
  const everyone = listPeople(today);
  const found = everyone.filter((person) => matches(person, state.q));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">People</h1>
          <p className="page-sub">
            {everyone.length === 1 ? "1 person" : `${everyone.length} people`} you are getting to know.
          </p>
        </div>
        <AddForm autoFocus={first(query.add) === "1"} />
      </header>

      {first(query.blocked) ? (
        <p className="banner banner-warn" role="status">
          @{first(query.blocked)} is blocked, so ACC will not add them.
        </p>
      ) : null}

      {first(query.add) === "manual" ? <ManualAddBox url={first(query.url)} /> : null}

      <div className="pp-toolbar">
        <form action="/people" className="pp-search" role="search">
          {(["view", "stage", "sort"] as const).map((key) =>
            state[key] !== DEFAULTS[key] ? <input key={key} type="hidden" name={key} value={state[key]} /> : null,
          )}
          <input
            className="input"
            type="search"
            name="q"
            defaultValue={state.q}
            placeholder="Search name, handle or note"
            aria-label="Search people"
          />
          {state.q ? (
            <Link className="btn btn-ghost btn-sm" href={listHref(state, { q: "" })}>
              Clear
            </Link>
          ) : null}
        </form>
        <nav className="segmented" aria-label="View">
          <Link href={listHref(state, { view: "table" })} aria-current={state.view === "table" ? "page" : undefined}>
            Table
          </Link>
          <Link href={listHref(state, { view: "board" })} aria-current={state.view === "board" ? "page" : undefined}>
            Board
          </Link>
        </nav>
      </div>

      {everyone.length === 0 ? (
        <p className="empty">No one here yet. Paste a link to a post above to add the first person.</p>
      ) : state.view === "board" ? (
        <Board people={found} goal={goal} today={today} />
      ) : (
        <TableView people={found} state={state} goal={goal} today={today} />
      )}

      <FindPeople topics={profile.topics} />
    </div>
  );
}

function AddForm({ autoFocus }: { autoFocus: boolean }) {
  return (
    <form action={addPersonFromLink} className="pp-add">
      <input
        className="input"
        name="url"
        type="url"
        inputMode="url"
        placeholder="Paste a post link to add someone"
        aria-label="Link to a post on X"
        autoFocus={autoFocus}
        required
      />
      <SubmitButton label="Add" pendingLabel="Adding" />
    </form>
  );
}

function ManualAddBox({ url }: { url: string }) {
  return (
    <section className="card">
      <p className="banner banner-warn">ACC could not read that post. Add it by hand instead.</p>
      <form action={addPersonManually} className="stack">
        <input type="hidden" name="url" value={url} />
        <div className="grid-2">
          <div className="field">
            <label htmlFor="add-handle">Their X handle</label>
            <input
              id="add-handle"
              className="input"
              name="handle"
              defaultValue={parsePostUrl(url)?.handle ?? ""}
              placeholder="@name"
              autoCapitalize="none"
              required
            />
          </div>
          <div className="field">
            <label htmlFor="add-name">Their name (optional)</label>
            <input id="add-name" className="input" name="name" />
          </div>
        </div>
        <div className="field">
          <label htmlFor="add-text">What the post says</label>
          <textarea id="add-text" className="textarea" name="text" required />
          <p className="hint">Copy the post text on X and paste it here.</p>
        </div>
        <div className="row">
          <SubmitButton label="Add" pendingLabel="Adding" />
          <Link className="btn btn-ghost btn-sm" href="/people">
            Try another link
          </Link>
        </div>
      </form>
    </section>
  );
}

function TableView({ people, state, goal, today }: { people: PersonView[]; state: ListState; goal: GoalInfo; today: string }) {
  const activeTab = TABS.find((tab) => tab.key === state.stage) ?? TABS[0];
  const shown = sortPeople(
    people.filter((person) => inTab(activeTab, person, today)),
    state.sort,
  );

  return (
    <section className="card card-flush">
      <nav className="tabs pp-tabs" aria-label="Stages">
        {TABS.map((tab) => (
          <Link
            key={tab.key}
            className="tab"
            href={listHref(state, { stage: tab.key })}
            aria-current={tab === activeTab ? "page" : undefined}
          >
            {tab.label} <span className="count">{people.filter((person) => inTab(tab, person, today)).length}</span>
          </Link>
        ))}
      </nav>
      {shown.length > 0 ? (
        <div className="table-wrap">
          <table className="table pp-table">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <SortHeader key={column.key} column={column} state={state} />
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((person) => (
                <PersonRow key={person.id} person={person} goal={goal} today={today} />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="pp-none small muted">{emptyMessage(activeTab, state.q)}</p>
      )}
    </section>
  );
}

function emptyMessage(tab: StageTab, q: string): string {
  if (q) return `No one matches "${q}".`;
  if (tab.key === "due") return "Nothing is due right now.";
  return "No one at this stage.";
}

function SortHeader({ column, state }: { column: Column; state: ListState }) {
  const activeKey = state.sort.replace(/^-/, "");
  const desc = state.sort.startsWith("-");
  const active = activeKey === column.key;
  const nextSort = (active ? !desc : column.firstDesc) ? `-${column.key}` : column.key;
  const classes = [column.numeric ? "r" : "", column.wide ? "pp-wide" : ""].filter(Boolean).join(" ");
  return (
    <th className={classes || undefined} aria-sort={active ? (desc ? "descending" : "ascending") : undefined}>
      <Link className={active ? "pp-sort pp-sort-on" : "pp-sort"} href={listHref(state, { sort: nextSort })}>
        {column.label}
        {active ? <span aria-hidden="true">{desc ? " ↓" : " ↑"}</span> : null}
      </Link>
    </th>
  );
}

function PersonRow({ person, goal, today }: { person: PersonView; goal: GoalInfo; today: string }) {
  const due = dueLabel(person.state.due, today);
  return (
    <tr>
      <td>
        <div className="pp-cell-person">
          <Avatar person={person} size="sm" />
          <div className="grow">
            <Link className="pp-row-link person-name truncate" href={`/people/${person.id}`}>
              {person.name || `@${person.handle}`}
            </Link>
            <div className="person-handle truncate">@{person.handle}</div>
          </div>
        </div>
      </td>
      <td>
        <StagePill stage={person.state.stage} wonLabel={goal.wonLabel} />
      </td>
      <td className="pp-nowrap">{nextLabel(person.state.next, goal)}</td>
      <td className={due.late ? "pp-nowrap pp-late" : "pp-nowrap"}>{due.text}</td>
      <td className="r pp-wide">{touches(person.state)}</td>
      <td className="pp-wide pp-nowrap muted">{daysAgo(person.state.lastActivityAt ?? person.createdAt, today)}</td>
      <td className="pp-wide pp-nowrap muted">{shortDay(localDay(person.createdAt))}</td>
    </tr>
  );
}

function Board({ people, goal, today }: { people: PersonView[]; goal: GoalInfo; today: string }) {
  const inStages = (stages: Stage[]) => people.filter((person) => stages.includes(person.state.stage));
  const closed = inStages(BOARD_CLOSED);
  return (
    <div className="pp-board">
      {BOARD_STAGES.map((stage) => {
        const column = inStages([stage]);
        return (
          <section key={stage} className="pp-col" aria-label={stageLabel(stage, goal.wonLabel)}>
            <header className="pp-col-head">
              <span>{stageLabel(stage, goal.wonLabel)}</span>
              <span className="count">{column.length}</span>
            </header>
            <BoardCards people={column} goal={goal} today={today} />
          </section>
        );
      })}
      <details className="pp-col pp-col-closed">
        <summary className="pp-col-head">
          <span>Dormant</span>
          <span className="count">{closed.length}</span>
        </summary>
        <BoardCards people={closed} goal={goal} today={today} />
      </details>
    </div>
  );
}

function BoardCards({ people, goal, today }: { people: PersonView[]; goal: GoalInfo; today: string }) {
  if (people.length === 0) return <p className="pp-col-empty tiny muted">No one</p>;
  return (
    <div className="pp-col-list">
      {people.map((person) => {
        const due = dueLabel(person.state.due, today);
        return (
          <Link key={person.id} className="pp-mini" href={`/people/${person.id}`}>
            <Avatar person={person} size="sm" />
            <div className="grow">
              <div className="person-name small truncate">{person.name || `@${person.handle}`}</div>
              <div className="tiny muted truncate">
                {nextLabel(person.state.next, goal)}
                {due.text ? (
                  <>
                    {" · "}
                    <span className={due.late ? "pp-late" : undefined}>{due.text}</span>
                  </>
                ) : null}
              </div>
            </div>
          </Link>
        );
      })}
    </div>
  );
}

function FindPeople({ topics }: { topics: string[] }) {
  return (
    <section className="stack-sm">
      <h2 className="section-title">Find people</h2>
      {topics.length > 0 ? (
        <div className="row">
          <span className="small muted">Search X for recent posts on your topics:</span>
          {topics.map((topic) => (
            <a key={topic} className="btn btn-sm" href={searchUrl(topic)} target="_blank" rel="noopener noreferrer">
              {topic}
            </a>
          ))}
        </div>
      ) : (
        <p className="small muted">
          Add your topics in <Link href="/settings">Settings</Link> to search X for people who post about them.
        </p>
      )}
    </section>
  );
}
