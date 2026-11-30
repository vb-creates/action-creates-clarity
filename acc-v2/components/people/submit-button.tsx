"use client";

import { useFormStatus } from "react-dom";

/** A submit button that shows it is working while its form's action runs. */
export function SubmitButton({
  label,
  pendingLabel,
  className = "btn btn-primary",
}: {
  label: string;
  pendingLabel: string;
  className?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending}>
      {pending ? pendingLabel : label}
    </button>
  );
}
