"use client";

import { useState } from "react";

const CONFIRM_WORD = "DELETE";

/** The field and button of the delete form. The button works only once DELETE is typed. */
export function DeleteConfirm() {
  const [typed, setTyped] = useState("");

  return (
    <>
      <div className="field">
        <label htmlFor="confirm">Type {CONFIRM_WORD} to confirm</label>
        <input
          id="confirm"
          name="confirm"
          className="input"
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
      </div>
      <div>
        <button type="submit" className="btn btn-danger" disabled={typed.trim() !== CONFIRM_WORD}>
          Delete everything
        </button>
      </div>
    </>
  );
}
