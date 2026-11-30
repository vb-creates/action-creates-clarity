import { saveJournal } from "@/app/write/actions";
import { SubmitButton } from "@/components/write/submit-button";

/** The daily note. Saving it also makes post drafts from it. Stands alone: used on Write and on Today. */
export function JournalBox() {
  return (
    <form className="card" action={saveJournal}>
      <div className="field">
        <label htmlFor="journal-text">What did you do, notice or learn today?</label>
        <textarea
          id="journal-text"
          name="text"
          className="textarea"
          placeholder="A few honest lines are enough."
          required
        />
      </div>
      <div className="row">
        <SubmitButton label="Save" pendingLabel="Saving" />
      </div>
    </form>
  );
}
