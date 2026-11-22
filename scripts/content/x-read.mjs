export function biggerAvatar(url) {
  return String(url || "").replace("_normal.", "_400x400.");
}

export function stripMediaLinks(text, urls = []) {
  let out = String(text || "");
  for (const item of urls) {
    const expanded = String(item.expanded_url || "");
    if (!item.url) continue;
    if (item.media_key || /\/(photo|video)\//.test(expanded)) out = out.split(item.url).join("");
  }
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function unwrap(raw) {
  if (!raw) return { posts: [], users: [], media: [], includedPosts: [] };
  const root = raw.data && !Array.isArray(raw.data) && Array.isArray(raw.data.data) ? raw.data : raw;
  const posts = Array.isArray(root.data) ? root.data : Array.isArray(root.posts) ? root.posts : Array.isArray(root) ? root : [];
  const includes = root.includes || {};
  return {
    posts,
    users: includes.users || [],
    media: includes.media || [],
    includedPosts: includes.posts || includes.tweets || [],
  };
}

function metric(metrics, names) {
  for (const name of names) {
    if (metrics && metrics[name] != null && metrics[name] !== "") {
      const number = Number(metrics[name]);
      if (Number.isFinite(number)) return number;
    }
  }
  return null;
}

export function postsFromBundle(raw) {
  const bundle = unwrap(raw);
  const users = new Map(bundle.users.map((user) => [String(user.id), user]));
  const media = new Map(bundle.media.map((item) => [item.media_key, item]));
  const included = new Map(bundle.includedPosts.map((post) => [String(post.id), post]));
  return bundle.posts.map((post) => {
    const user = users.get(String(post.author_id)) || {};
    const urls = [...(post.entities?.urls || []), ...(post.note_tweet?.entities?.urls || [])];
    const keys = post.attachments?.media_keys || [];
    const items = keys.map((key) => media.get(key)).filter(Boolean).map((item) => ({
      type: item.type === "video" || item.type === "animated_gif" ? "video" : "photo",
      url: item.url || "",
      preview: item.preview_image_url || item.url || "",
    })).filter((item) => item.url || item.preview);
    const refs = post.referenced_posts || post.referenced_tweets || [];
    const quote = refs.find((item) => item && item.type === "quoted");
    const quoted = quote ? included.get(String(quote.id)) : null;
    const quotedUser = quoted ? users.get(String(quoted.author_id)) : null;
    const metrics = post.public_metrics || {};
    return {
      id: String(post.id || ""),
      text: stripMediaLinks(post.note_tweet?.text || post.text || "", urls),
      created_at: String(post.created_at || ""),
      views: metric(metrics, ["impression_count", "views"]),
      replies: metric(metrics, ["reply_count", "replies"]),
      reposts: metric(metrics, ["repost_count", "retweet_count", "reposts"]),
      likes: metric(metrics, ["like_count", "likes"]),
      bookmarks: metric(metrics, ["bookmark_count", "bookmarks"]),
      name: String(user.name || ""),
      handle: String(user.username || post.username || ""),
      avatar: biggerAvatar(user.profile_image_url || ""),
      media: items,
      quote_handle: quotedUser?.username || (quote ? "" : ""),
      in_reply_to_user_id: post.in_reply_to_user_id || "",
      conversation_id: post.conversation_id ? String(post.conversation_id) : "",
      referenced: refs,
    };
  }).filter((post) => post.id);
}
