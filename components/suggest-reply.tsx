"use client";

import React, { useState } from "react";
import { replyComposerUrl, type LinkHost } from "@/lib/queues";

export function SuggestReply({ text, tweetId, host, postUrl }: { text: string; tweetId: string; host: LinkHost; postUrl: string }) {
  const [value, setValue] = useState(text);
  const open = /^\d+$/.test(tweetId) ? replyComposerUrl(value, tweetId, host) : "";
  return (
    <div className="suggest">
      <p className="kicker">ACC suggests · edit before sending</p>
      <textarea aria-label="ACC suggests · edit before sending" value={value} onChange={(event) => setValue(event.target.value)} rows={4} />
      <div className="actions">
        {postUrl ? <a className="btn" href={postUrl} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
        {open ? <a className="btn primary" href={open} target="_blank" rel="noopener noreferrer">Open post</a> : null}
      </div>
    </div>
  );
}
