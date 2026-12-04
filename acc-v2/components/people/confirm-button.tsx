"use client";

/** A submit button that asks first. Cancelling stops the form from submitting. */
export function ConfirmButton({ label, message, className }: { label: string; message: string; className: string }) {
  return (
    <button
      type="submit"
      className={className}
      onClick={(event) => {
        if (!window.confirm(message)) event.preventDefault();
      }}
    >
      {label}
    </button>
  );
}
