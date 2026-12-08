import { PeopleActionForm, ReplyActions, SkipChoices } from "./action-form";
import Link from "next/link";
import { Avatar, StagePill } from "./person-bits";
import { daysAgo, nextLabel } from "./format";
import { localDay } from "@/lib/people-workspace/dates";
import { profileUrl } from "@/lib/people-workspace/view";
import { GOALS, type PersonView } from "@/lib/people-workspace/types";
import { peopleReplyEnabled } from "@/lib/people-workspace/reply-writer";
import { XPost } from "./x-post";
const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" } as const;
export function PersonCard({ person, flow }: {
    person: PersonView;
    flow?: { revision: string; postId: string; queue: string; suggestions: string[] };
}) {
    const fields = flow && { personId: String(person.id), postId: flow.postId, revision: flow.revision };
    const canReply = fields && person.state.next === "reply";
    const target = person.openTarget;
    const context = target ? person.replyContext : person.recentThread;
    return <article className={person.state.stage === "talking" ? "card card-hot" : "card"}>
   <PersonHeader person={person} wonLabel="Marked subscribed"/>
   <p className="small muted">{person.state.reason}</p>
   <h2 className="card-title">{person.queueKind === "incoming" ? "Reply back" : nextLabel(person.state.next, GOALS.newsletter)}</h2>
   {(target || context?.length) && <section className="stack-sm" aria-label="Public conversation">
     {context?.length ? <div className="row-between">
       <h3 className="small">Conversation</h3>
       {canReply && target && <a className="small" href={"#people-reply-" + target.tweetId}>Jump to reply</a>}
     </div> : null}
     <ol className="pp-x-thread">
       {context?.map(item => <li key={item.id}>
         <XPost id={item.id} url={item.url} text={item.text} at={item.at}
           name={item.speaker === "You" ? "You" : undefined} />
       </li>)}
       {target && <li key={target.tweetId}>
         <XPost id={target.tweetId} url={target.url} text={target.text} name={person.name || undefined}
           at={target.createdAt} hotkey="o" label="Open the post you’re replying to on X" />
       </li>}
     </ol>
   </section>}
   {canReply && <ReplyActions key={fields.personId + ":" + fields.postId} fields={{ ...fields, action: "reply" }}
     suggestions={flow.suggestions} writerEnabled={peopleReplyEnabled()} />}
   {fields && person.state.stage === "new" && person.queueKind === "staged" && <SkipChoices fields={{ ...fields, action: "skip" }} />}
   {fields && person.state.next === "wait" && flow.queue === "waiting" &&
     <PeopleActionForm fields={{ ...fields, action: "they_replied" }} label="They replied" hotkey="r" />}
   {person.queueKind === "dm" &&
     <a className="btn" href={/^\d+$/.test(person.xUserId) ? "https://x.com/messages/compose?recipient_id=" + person.xUserId : profileUrl(person.handle)} {...NEW_TAB}>Open conversation on X</a>}
   <Link href={"/people/" + person.id}>View interaction history</Link>
 </article>;
}
function PersonHeader({ person, wonLabel }: {
    person: PersonView;
    wonLabel: string;
}) {
    const today = localDay();
    const lastActivity = person.state.lastActivityAt;
    return (<header className="pp-head">
      <Avatar person={person}/>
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
      <StagePill stage={person.state.stage} wonLabel={wonLabel}/>
    </header>);
}
