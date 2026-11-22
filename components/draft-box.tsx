"use client";

import { useState } from "react";

export function DraftBox({ initial, avatar }: { initial: string; avatar?: string }) {
  const [text, setText] = useState(initial);
  return (
    <div className="x-compose">
      <div className="identity">
        {avatar ? <img className="avatar" src={avatar} alt="" /> : <span className="avatar">V</span>}
        <div>
          <strong>Vaibhav</strong>
          <p className="hint">@VaibhavCreates</p>
        </div>
      </div>
      <textarea name="draft" aria-label="My draft in my words" rows={8} value={text} onChange={(event) => setText(event.target.value)} />
      <p className="hint compose-count">{text.length} characters · no quota</p>
    </div>
  );
}
