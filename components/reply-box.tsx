"use client";

import { useRef } from "react";

export function ReplyBox({
  action,
  id,
  suggested,
}: {
  action: (formData: FormData) => void | Promise<void>;
  id: number;
  suggested: string;
}) {
  const intent = useRef<HTMLInputElement>(null);

  return (
    <form
      action={action}
      className="reply-box"
      onKeyDown={(event) => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          if (intent.current) intent.current.value = "reply";
          event.currentTarget.requestSubmit();
        }
      }}
    >
      <input type="hidden" name="id" value={id} />
      <input ref={intent} type="hidden" name="intent" value="reply" />
      <div className="reply-head">
        <strong>Your reply</strong>
        <button className="btn ghost" type="submit" onClick={() => { if (intent.current) intent.current.value = "draft"; }}>
          Draft with AI
        </button>
      </div>
      <textarea name="reply" rows={5} defaultValue={suggested} placeholder="Write your reply. It prefills on X." aria-label="Your reply" />
      <p className="draft-note">AI drafts are a start. Make it yours. ACC learns your tone from every edit.</p>
      <button className="btn primary reply-go" type="submit" onClick={() => { if (intent.current) intent.current.value = "reply"; }}>
        Reply on X <kbd>Ctrl Enter</kbd>
      </button>
      <button className="text-btn skip" type="submit" onClick={() => { if (intent.current) intent.current.value = "skip"; }}>
        Skip
      </button>
    </form>
  );
}
