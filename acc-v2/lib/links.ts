// Links that open X with the text ready. ACC never sends anything itself.
// Pure functions, safe to import from client components.

export function cleanHandle(handle: string): string {
  return handle.trim().replace(/^@+/, "");
}

export function profileUrl(handle: string): string {
  return `https://x.com/${encodeURIComponent(cleanHandle(handle))}`;
}

/** Opens the X composer as a reply to one post. */
export function replyIntent(tweetId: string, text: string): string {
  const params = new URLSearchParams({ in_reply_to: tweetId, text });
  return `https://x.com/intent/post?${params.toString()}`;
}

/** Opens the X composer for a new post. */
export function postIntent(text: string): string {
  return `https://x.com/intent/post?${new URLSearchParams({ text }).toString()}`;
}

/**
 * Opens a DM with the text ready when the numeric user id is known.
 * Without it, opens the profile: the user copies the text and taps Message.
 */
export function dmLink(person: { xUserId: string; handle: string }, text: string): string {
  if (!/^\d+$/.test(person.xUserId)) return profileUrl(person.handle);
  const params = new URLSearchParams({ recipient_id: person.xUserId, text });
  return `https://x.com/messages/compose?${params.toString()}`;
}

/** Live X search for a topic: recent posts with a few replies already. */
export function searchUrl(topic: string): string {
  const params = new URLSearchParams({ q: `${topic} min_replies:2 -filter:replies lang:en`, f: "live" });
  return `https://x.com/search?${params.toString()}`;
}
