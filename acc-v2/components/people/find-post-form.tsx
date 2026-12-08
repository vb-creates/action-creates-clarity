"use client";

import { useActionState } from "react";
import { addPostForPerson } from "@/app/people/actions";
import { SubmitButton } from "@/components/people/submit-button";

export function FindPostForm({ personId, fieldId }: { personId: number; fieldId: string }) {
  const [state, formAction] = useActionState(addPostForPerson, { error: "" });

  return (
    <form action={formAction} className="stack-sm">
      <input type="hidden" name="personId" value={personId} />
      <label className="label" htmlFor={fieldId}>
        Paste the link to their post
      </label>
      <div className="pp-inline">
        <input
          id={fieldId}
          className="input"
          name="url"
          type="url"
          inputMode="url"
          placeholder="https://x.com/name/status/123"
          data-hotkey="e"
          aria-keyshortcuts="e"
          required
        />
        <SubmitButton label="Save post" pendingLabel="Saving" />
      </div>
      {state.error ? (
        <p className="hint pp-error" role="alert">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
