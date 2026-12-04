"use client";

import { useFormStatus } from "react-dom";

/** A submit button that shows it is working while its form's action runs. */
export function SubmitButton({
  label,
  pendingLabel,
  hotkey,
  className = "btn",
  disabled = false,
}: {
  label: string;
  pendingLabel: string;
  /** Shared key from the hotkey table; also shown as a hint after the label. */
  hotkey?: string;
  className?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={disabled || pending} data-hotkey={hotkey} aria-busy={pending}>
      {pending ? pendingLabel : label}
      {hotkey && !pending ? <span className="kbd">{hotkey.toUpperCase()}</span> : null}
    </button>
  );
}
