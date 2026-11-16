export type LinkHost = "x.com" | "twitter.com";

export function httpsLink(raw: string, host: LinkHost = "x.com"): string {
  const value = raw.trim();
  if (!value || /^(x|twitter):/i.test(value)) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  const name = url.hostname.replace(/^www\./, "");
  const xHost = name === "x.com" || name === "twitter.com" || name === "mobile.twitter.com";
  if (!xHost) return value;
  const switched = (host === "twitter.com" && url.pathname === "/intent/post") || (host === "x.com" && url.pathname === "/intent/tweet") || (name === "mobile.twitter.com") || (name === "x.com" && host === "twitter.com") || (name === "twitter.com" && host === "x.com");
  if (!switched) return value;
  url.protocol = "https:";
  url.hostname = host;
  if (host === "twitter.com" && url.pathname === "/intent/post") url.pathname = "/intent/tweet";
  if (host === "x.com" && url.pathname === "/intent/tweet") url.pathname = "/intent/post";
  return url.toString();
}

export function goHref(url: string): string {
  const safe = safeGoUrl(url);
  return safe ? `/go?u=${encodeURIComponent(safe)}` : "";
}

function safeGoUrl(raw: string): string {
  const value = raw.trim();
  if (!value || /^(x|twitter):/i.test(value)) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  const name = url.hostname.replace(/^www\./, "");
  const xHost = name === "x.com" || name === "twitter.com" || name === "mobile.twitter.com";
  if (url.protocol !== "https:" || url.username || url.password || !xHost) return "";
  if (url.pathname === "/messages/compose") {
    if ((url.searchParams.get("text") || "").trim()) return "";
    if (!/^\d+$/.test(url.searchParams.get("recipient_id") || "")) return "";
    return value;
  }
  if (composePath(value)) {
    const id = url.searchParams.get("in_reply_to") || "";
    if (!/^\d+$/.test(id)) return "";
  }
  return value;
}

function composePath(raw: string): boolean {
  try {
    const path = new URL(raw).pathname;
    return path === "/intent/tweet" || path === "/intent/post" || path.includes("/compose");
  } catch {
    return false;
  }
}
