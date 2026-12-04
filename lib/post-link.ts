export function postIntent(text: string): string {
  // VB's approved exception for new posts (Nov 22 2026): Open on X may use
  // https://x.com/intent/post?text= with no in_reply_to. Replies keep in_reply_to.
  const url = new URL("https://x.com/intent/post");
  url.searchParams.set("text", text.trim().slice(0, 1500));
  return url.toString();
}
