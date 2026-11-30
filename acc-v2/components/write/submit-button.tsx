"use client";

import { useFormStatus } from "react-dom";

/** The primary button of a form. Shows `pendingLabel` while the form's action runs. */
export function SubmitButton({ label, pendingLabel }: { label: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn btn-primary" disabled={pending}>
      {pending ? pendingLabel : label}
    </button>
  );
}
