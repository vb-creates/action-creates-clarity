"use client";

import { useEffect } from "react";

export function GoRedirect({ url }: { url: string }) {
  useEffect(() => {
    if (url) window.location.replace(url);
  }, [url]);
  if (!url) return <p>That link is not an https address.</p>;
  return (
    <>
      <h1>Opening</h1>
      <p><a href={url}>{url}</a></p>
      <p className="hint">If this page stays put, use the link.</p>
    </>
  );
}
