// Form fields shared by onboarding and settings. Server components: no state needed.

import { BUDGETS, type Minutes } from "@/lib/types";
import { TopicPicker } from "@/components/setup/topic-picker";

const MINUTE_OPTIONS = Object.keys(BUDGETS).map(Number) as Minutes[];

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function dayLine(minutes: Minutes): string {
  const { replies, dms, posts } = BUDGETS[minutes];
  return [count(replies, "reply", "replies"), count(dms, "DM", "DMs"), count(posts, "post", "posts")].join(", ");
}

export function IdentityFields({ name, handle }: { name: string; handle: string }) {
  return (
    <>
      <div className="field">
        <label htmlFor="name">Your name</label>
        <input id="name" name="name" className="input" defaultValue={name} required autoComplete="name" />
      </div>
      <div className="field">
        <label htmlFor="handle">Your X handle</label>
        <input
          id="handle"
          name="handle"
          className="input"
          defaultValue={handle}
          required
          placeholder="@yourhandle"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </div>
    </>
  );
}

export function OfferField({ offer }: { offer: string }) {
  return (
    <div className="field">
      <label htmlFor="offer">What do you do, and for whom?</label>
      <input
        id="offer"
        name="offer"
        className="input"
        defaultValue={offer}
        placeholder="I help small shops get found on Google."
      />
      <p className="hint">One line is enough.</p>
    </div>
  );
}

export function TopicsField({ topics }: { topics: string[] }) {
  return <TopicPicker topics={topics} />;
}

export function MinutesChoices({ minutes }: { minutes: Minutes }) {
  return (
    <div className="choice-grid" role="radiogroup" aria-label="Time per day">
      {MINUTE_OPTIONS.map((option) => (
        <label key={option} className="choice ob-choice">
          <input type="radio" name="minutes" value={option} defaultChecked={option === minutes} />
          <span className="strong">{option} minutes</span>
          <span className="hint">{dayLine(option)}</span>
        </label>
      ))}
    </div>
  );
}
