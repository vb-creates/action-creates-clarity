import "@/app/people/people.css";

import Link from "next/link";
import { recordEvent, undoLast } from "@/app/people/actions";
import { DmBox } from "@/components/people/dm-box";
import { FindPostForm } from "@/components/people/find-post-form";
import { daysAgo } from "@/components/people/format";
import type { DmKind } from "@/components/people/kinds";
import { Avatar, Kbd, StagePill } from "@/components/people/person-bits";
import { ReplyBox } from "@/components/people/reply-box";
import { aiStatus } from "@/lib/ai";
import { isDue } from "@/lib/cadence";
import { localDay } from "@/lib/dates";
import { starters } from "@/lib/drafts";
import { dmLink, profileUrl } from "@/lib/links";
import { GOALS, type EventKind, type GoalInfo, type PersonView, type Profile, type Target } from "@/lib/types";

const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" } as const;

interface TapAction {
  kind: EventKind;
  label: string;
  /** Shared hotkey from SPEC-V2, when this action has one. */
  hotkey?: string;
}

/** The one card that shows a person and their next step. Stands alone on any page. */
export function PersonCard({ person, profile }: { person: PersonView; profile: Profile }) {
  const goal = GOALS[profile.goalKind];
  return (
    <article className={person.state.stage === "talking" ? "card card-hot" : "card"}>
      <PersonHeader person={person} wonLabel={goal.wonLabel} />
      <p className="small muted">{person.state.reason}</p>
      <NextStep person={person} goal={goal} />
      <QuietActions person={person} wonLabel={goal.wonLabel} />
    </article>
  );
}

function PersonHeader({ person, wonLabel }: { person: PersonView; wonLabel: string }) {
  const today = localDay();
  const lastActivity = person.state.lastActivityAt;
  return (
    <header className="pp-head">
      <Avatar person={person} />
      <div className="grow">
        <div className="pp-head-names">
          <Link className="person-name pp-name" href={`/people/${person.id}`}>
            {person.name || `@${person.handle}`}
          </Link>
          <a className="person-handle" href={profileUrl(person.handle)} {...NEW_TAB}>
            @{person.handle}
          </a>
        </div>
        <p className="tiny muted">
          Added {daysAgo(person.createdAt, today)}
          {lastActivity ? ` · Last activity ${daysAgo(lastActivity, today)}` : null}
        </p>
      </div>
      <StagePill stage={person.state.stage} wonLabel={wonLabel} />
    </header>
  );
}

function NextStep({ person, goal }: { person: PersonView; goal: GoalInfo }) {
  switch (person.state.next) {
    case "reply":
      return person.openTarget ? (
        <ReplyStep person={person} target={person.openTarget} />
      ) : (
        <FindPostStep person={person} />
      );
    case "find_post":
      // Not due yet: the reason line already says when to come back.
      return isDue(person.state, localDay()) ? <FindPostStep person={person} /> : null;
    case "dm1":
      return <DmStep person={person} kind="dm1" label="First DM" />;
    case "dm2":
      return <DmStep person={person} kind="dm2" label="Follow-up DM" />;
    case "ask":
      return <DmStep person={person} kind="ask" label={goal.askLabel} />;
    case "chat":
      return <ChatStep person={person} />;
    case "wait":
    case "none":
      return null;
  }
}

function ReplyStep({ person, target }: { person: PersonView; target: Target }) {
  const hasAiDrafts = target.aiDrafts.length > 0;
  return (
    <>
      <div className="stack-sm">
        {target.text ? (
          <p className="quote small">{target.text}</p>
        ) : (
          <p className="small muted">ACC could not read this post. Open it on X to read it.</p>
        )}
        <a className="tiny" href={target.url} {...NEW_TAB}>
          Open the post on X
        </a>
      </div>
      <ReplyBox
        key={target.id}
        fieldId={`reply-${person.id}`}
        targetId={target.id}
        tweetId={target.tweetId}
        savedDraft={target.draft}
        choices={hasAiDrafts ? target.aiDrafts : starters("reply")}
        choicesLabel={hasAiDrafts ? "Drafts in your voice" : "Ways to start"}
      />
    </>
  );
}

function FindPostStep({ person }: { person: PersonView }) {
  return (
    <>
      <div className="row-between">
        <p className="strong small">Find a recent post by @{person.handle}</p>
        <a className="btn btn-sm" href={profileUrl(person.handle)} data-hotkey="o" aria-keyshortcuts="o" {...NEW_TAB}>
          Open their profile <Kbd k="O" />
        </a>
      </div>
      <FindPostForm key={person.id} personId={person.id} fieldId={`post-link-${person.id}`} />
    </>
  );
}

function DmStep({ person, kind, label }: { person: PersonView; kind: DmKind; label: string }) {
  const recipient = { xUserId: person.xUserId, handle: person.handle };
  const opensProfile = dmLink(recipient, "") === profileUrl(person.handle);
  return (
    <>
      <DmBox
        key={`${person.id}-${kind}`}
        fieldId={`dm-${person.id}`}
        personId={person.id}
        kind={kind}
        recipient={recipient}
        label={label}
        starters={starters(kind)}
        canWriteDrafts={aiStatus().on}
      />
      {opensProfile ? <p className="hint">X will open their profile. Tap Message there and paste your text.</p> : null}
    </>
  );
}

function ChatStep({ person }: { person: PersonView }) {
  return (
    <div className="row">
      <TapButton personId={person.id} action={{ kind: "topic_touched", label: "We talked about my topic" }} className="btn btn-primary" />
      <a className="btn" href={dmLink(person, "")} data-hotkey="o" aria-keyshortcuts="o" {...NEW_TAB}>
        Open DMs <Kbd k="O" />
      </a>
    </div>
  );
}

function TapButton({ personId, action, className }: { personId: number; action: TapAction; className: string }) {
  return (
    <form action={recordEvent.bind(null, personId, action.kind)}>
      <button type="submit" className={className} data-hotkey={action.hotkey} aria-keyshortcuts={action.hotkey}>
        {action.label}
        {action.hotkey ? <Kbd k={action.hotkey.toUpperCase()} /> : null}
      </button>
    </form>
  );
}

/** Which one-tap updates make sense for where this person is. */
function tapActions(person: PersonView, wonLabel: string): TapAction[] {
  const { stage, dmsSent, theyDmed } = person.state;
  const dormant = stage === "dormant";
  const actions: TapAction[] = [];

  if (stage === "engaging" || (dormant && dmsSent === 0 && !theyDmed)) {
    actions.push({ kind: "they_replied", label: "They replied", hotkey: "r" });
  }
  if (!theyDmed && (stage === "talking" || stage === "dm_sent" || (dormant && dmsSent > 0))) {
    actions.push({ kind: "they_dmed", label: "They replied in DMs", hotkey: "m" });
  }
  if (stage === "in_dms" || stage === "asked" || (dormant && theyDmed)) {
    actions.push({ kind: "won", label: wonLabel });
  }
  return actions;
}

function QuietActions({ person, wonLabel }: { person: PersonView; wonLabel: string }) {
  const { stage } = person.state;
  const canOptOut = stage !== "won" && stage !== "opted_out";
  const canUndo = person.events.some((event) => event.kind !== "added" && event.kind !== "note");
  const actions = tapActions(person, wonLabel);
  if (actions.length === 0 && !canOptOut && !canUndo) return null;

  return (
    <div className="row pp-quiet">
      {actions.map((action) => (
        <TapButton key={action.kind} personId={person.id} action={action} className="btn btn-sm" />
      ))}
      {canOptOut ? (
        <TapButton personId={person.id} action={{ kind: "opted_out", label: "Opt out" }} className="btn btn-ghost btn-sm" />
      ) : null}
      {canUndo ? (
        <form action={undoLast.bind(null, person.id)}>
          <button type="submit" className="btn btn-ghost btn-sm" data-hotkey="u" aria-keyshortcuts="u">
            Undo <Kbd k="U" />
          </button>
        </form>
      ) : null}
    </div>
  );
}
