import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

export function loadConfig(file = path.join(here, "config.json")) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function istDate(iso) {
  const date = new Date(iso);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export function readBundle(raw) {
  const body = typeof raw === "string" ? JSON.parse(raw) : raw;
  const root = body && body.data && !Array.isArray(body.data) && Array.isArray(body.data.data) ? body.data : body;
  const posts = [];
  const users = new Map();
  const list = Array.isArray(root?.data) ? root.data : Array.isArray(root?.posts) ? root.posts : Array.isArray(root) ? root : [];
  const included = [...(root?.includes?.users || []), ...(root?.includes?.tweets || [])];
  for (const user of included) {
    if (user && (user.username || user.screen_name)) users.set(String(user.id), user);
  }
  for (const post of list) {
    if (!post) continue;
    const author = post.author || post.user || null;
    if (author && (author.username || author.screen_name)) users.set(String(author.id || author.id_str), author);
    const id = String(post.id || post.id_str || "");
    if (!id) continue;
    posts.push({
      id,
      text: String(post.text || post.raw_text || ""),
      authorId: String(post.author_id || author?.id || author?.id_str || ""),
      createdAt: String(post.created_at || ""),
      metrics: post.public_metrics || {
        like_count: Number(post.likes || 0),
        reply_count: Number(post.replies || 0),
        retweet_count: Number(post.retweets || 0),
        quote_count: Number(post.quotes || 0),
        impression_count: Number(post.views || 0),
      },
      conversationId: String(post.conversation_id || ""),
      inReplyTo: String(post.in_reply_to_user_id || ""),
      referenced: referencedOf(post),
    });
  }
  const includedPosts = [...(root?.includes?.tweets || []), ...(root?.includes?.posts || [])];
  for (const tweet of includedPosts) {
    if (!tweet?.id) continue;
    if (posts.some((post) => post.id === String(tweet.id))) continue;
    posts.push({
      id: String(tweet.id),
      text: String(tweet.text || ""),
      authorId: String(tweet.author_id || ""),
      createdAt: String(tweet.created_at || ""),
      metrics: tweet.public_metrics || {},
      conversationId: String(tweet.conversation_id || ""),
      inReplyTo: String(tweet.in_reply_to_user_id || ""),
      referenced: referencedOf(tweet),
    });
  }
  return { posts, users };
}

function referencedOf(post) {
  const raw = post.referenced_posts || post.referenced_tweets || [];
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => (typeof item === "string" ? { type: "replied_to", id: item } : item));
}

function userOf(users, authorId) {
  const user = users.get(String(authorId)) || {};
  return {
    id: String(user.id || authorId || ""),
    username: String(user.username || user.screen_name || ""),
    name: String(user.name || ""),
    bio: String(user.description || user.raw_description?.text || ""),
    followers: Number(user.public_metrics?.followers_count ?? user.followers ?? 0),
    avatar: String(user.profile_image_url || user.profile_image_url_https || ""),
  };
}

function hasTerm(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:[^a-z0-9]|$)`, "i").test(text);
}

function hits(text, terms) {
  return (terms || []).filter((term) => hasTerm(text, term));
}

function blockedText(text, terms) {
  const hay = String(text || "").toLowerCase();
  return (terms || []).some((term) => {
    const needle = String(term).toLowerCase();
    if (/[^a-z0-9\s]/i.test(term)) return hay.includes(needle);
    return hasTerm(hay, term);
  });
}

function ageHours(created, now) {
  const left = Date.parse(created);
  const right = Date.parse(now);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 9999;
  return (right - left) / 3600000;
}

function followerPhrase(count) {
  if (count >= 1000) {
    const value = count / 1000;
    const text = value >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);
    return `${text}K followers`;
  }
  return `${count} followers`;
}

function agoPhrase(hours) {
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.max(1, Math.round(hours))}h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

function said(term) {
  if (term === "email list") return "email lists";
  if (term === "my newsletter" || term === "newsletter") return "newsletters";
  return term;
}

export function scoreAuthors(bundles, config, now) {
  const byUser = new Map();
  for (const bundle of bundles) {
    for (const post of bundle.posts) {
      const user = userOf(bundle.users, post.authorId);
      if (!user.username) continue;
      const row = byUser.get(user.username.toLowerCase()) || { user, posts: [] };
      row.user = user.followers ? user : row.user;
      row.posts.push(post);
      byUser.set(user.username.toLowerCase(), row);
    }
  }
  const pool = [];
  for (const row of byUser.values()) {
    const name = row.user.username;
    const excluded = config.exclude_usernames.some((item) => item.toLowerCase() === name.toLowerCase()) || row.user.id === config.vb_user_id;
    if (excluded) continue;
    if (hits(row.user.bio, config.brand_terms).length) continue;
    if (blockedText(row.user.bio, config.block_terms)) continue;
    const followers = row.user.followers;
    if (followers < config.follower_min || followers > config.follower_max) continue;
    const windowHours = Number(config.active_hours || 24);
    const recent = row.posts
      .map((post) => ({ post, hours: ageHours(post.createdAt, now), terms: hits(post.text, config.craft_terms || []) }))
      .filter((item) => item.hours >= 0 && item.hours <= windowHours)
      .sort((a, b) => a.hours - b.hours || b.post.id.localeCompare(a.post.id));
    if (recent.some((item) => blockedText(item.post.text, config.block_terms))) continue;
    const taste = config.taste || null;
    if (taste && droppedByTaste(taste, row.user, recent.map((item) => item.post.text).join("\n"))) continue;
    const bioTerms = hits(row.user.bio, config.bio_signals || []);
    const craft = recent.filter((item) => item.terms.length);
    if (!recent.length || (!bioTerms.length && !craft.length)) continue;
    const best = craft[0] || recent[0];
    const audience = hits(row.user.bio, config.audience_terms);
    if (!/^\d+$/.test(best.post.id) || !best.post.text.trim()) continue;
    const active = true;
    const engagement = engagementRate(row.posts, followers);
    const weights = config.weights;
    const parts = {
      followers: weights.followers,
      active: active ? weights.active : 0,
      topic_bio: Math.min(weights.topic_bio, bioTerms.length * 8),
      topic_post: Math.min(weights.topic_post, best.terms.length * 12),
      audience: audience.length ? weights.audience : 0,
      engagement: Math.min(weights.engagement, Math.round(engagement * 100 * weights.engagement)),
      ...(taste ? { taste: tasteScore(taste, best.post.text, followers) } : {}),
    };
    const score = Object.values(parts).reduce((sum, value) => sum + value, 0);
    const reasons = [
      best.terms.length ? `Posted about ${said(best.terms[0])} ${agoPhrase(best.hours)}` : `Posted ${agoPhrase(best.hours)}`,
      followerPhrase(followers),
    ];
    if (bioTerms.length) reasons.push(`Bio mentions ${bioTerms[0]}`);
    if (audience.length) reasons.push(`Bio signals ${audience[0]}`);
    const metrics = best.post.metrics || {};
    pool.push({
      user_id: row.user.id,
      username: name,
      name: row.user.name,
      avatar_url: row.user.avatar,
      followers,
      bio: row.user.bio,
      score,
      parts,
      reasons,
      recent_post: {
        id: best.post.id,
        url: `https://x.com/${name}/status/${best.post.id}`,
        text: best.post.text,
        created_at: best.post.createdAt,
        metrics: {
          likes: Number(metrics.like_count || 0),
          replies: Number(metrics.reply_count || 0),
          reposts: Number(metrics.retweet_count || 0),
          quotes: Number(metrics.quote_count || 0),
          ...(typeof metrics.impression_count === "number" ? { views: metrics.impression_count } : {}),
        },
      },
      matched_terms: [...new Set([...best.terms, ...bioTerms, ...audience])],
      last_active: best.post.createdAt,
    });
  }
  pool.sort((a, b) => b.score - a.score || a.username.localeCompare(b.username));
  return pool.slice(0, config.pool_size);
}

function droppedByTaste(taste, user, text) {
  const handle = String(user.username || "").toLowerCase();
  const id = String(user.id || "");
  if ((taste.blocked_ids || []).some((item) => String(item) === id)) return true;
  if ((taste.blocked_handles || []).some((item) => String(item).toLowerCase() === handle)) return true;
  const hay = `${user.bio || ""}\n${text}`.toLowerCase();
  return (taste.blocked_phrases || []).some((phrase) => hay.includes(String(phrase).toLowerCase()));
}

function tasteScore(taste, text, followers) {
  const tokens = String(text || "").toLowerCase().match(/[a-z][a-z0-9']{2,}/g) || [];
  const weights = taste.token_weights || {};
  let score = 0;
  for (const token of new Set(tokens)) score += Number(weights[token] || 0);
  score = Math.max(-20, Math.min(20, score));
  const min = Number(taste.follower_min);
  const max = Number(taste.follower_max);
  if (Number.isFinite(min) && Number.isFinite(max) && max >= min && followers) {
    score += followers >= min && followers <= max ? 8 : -4;
  }
  return Math.round(score * 1000) / 1000;
}

function engagementRate(posts, followers) {
  if (!posts.length || !followers) return 0;
  const rates = posts.map((post) => {
    const metrics = post.metrics || {};
    const actions = Number(metrics.like_count || 0) + Number(metrics.reply_count || 0) + Number(metrics.retweet_count || 0) + Number(metrics.quote_count || 0);
    const views = Number(metrics.impression_count || 0);
    return views > 0 ? actions / views : actions / followers;
  });
  return rates.reduce((sum, value) => sum + value, 0) / rates.length;
}

function withinHours(created, now, hours) {
  const span = (Date.parse(now) - Date.parse(created)) / 3600000;
  return span >= 0 && span <= hours;
}

function fromVb(bundle, post, config) {
  if (post.authorId === config.vb_user_id) return true;
  const author = userOf(bundle.users, post.authorId);
  return author.id === config.vb_user_id || author.username.toLowerCase() === config.vb_username.toLowerCase();
}

export function buildComments(vbBundle, replyBundle, config, now) {
  const owned = [];
  for (const post of vbBundle.posts) {
    if (withinHours(post.createdAt, now, 48) && fromVb(vbBundle, post, config) && !post.inReplyTo && !post.referenced.some((item) => item.type === "replied_to")) owned.push(post);
  }
  for (const post of replyBundle.posts) {
    if (withinHours(post.createdAt, now, 48) && fromVb(replyBundle, post, config) && !post.inReplyTo && !post.referenced.some((item) => item.type === "replied_to")) owned.push(post);
  }
  const roots = new Set(owned.map((post) => post.id));
  const byId = new Map(owned.map((post) => [post.id, post]));
  const vbFileMissing = vbBundle.posts.length === 0;
  const comments = [];
  for (const post of replyBundle.posts) {
    if (!withinHours(post.createdAt, now, 48)) continue;
    if (fromVb(replyBundle, post, config)) continue;
    const author = userOf(replyBundle.users, post.authorId);
    if (!author.username) continue;
    const repliedTo = String(post.referenced.find((item) => item.type === "replied_to")?.id || "");
    const onKnown = roots.has(post.conversationId) || (repliedTo && roots.has(repliedTo));
    const addressed = post.inReplyTo === config.vb_user_id;
    if (post.inReplyTo && !addressed) continue;
    if (!onKnown && !(addressed && vbFileMissing)) continue;
    const parentId = roots.has(post.conversationId) ? post.conversationId : repliedTo || post.conversationId;
    const parent = byId.get(parentId);
    comments.push({
      id: post.id,
      url: `https://x.com/${author.username}/status/${post.id}`,
      text: post.text,
      created_at: post.createdAt,
      author: { username: author.username, name: author.name, followers: author.followers },
      on_post: {
        id: parent?.id || parentId,
        url: `https://x.com/${config.vb_username}/status/${parent?.id || parentId}`,
        text: parent?.text || "",
      },
    });
  }
  comments.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return comments;
}

function readDir(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => ({
    name,
    body: JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")),
  }));
}

function write(dir, name, value) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), `${JSON.stringify(value, null, 2)}\n`);
}

export function buildVbSync(ownBundle, replyBundle, config, generatedAt) {
  const parents = new Map();
  for (const post of ownBundle.posts) parents.set(post.id, post);
  const vbReplies = [];
  const skipped = [];
  for (const post of ownBundle.posts) {
    const author = userOf(ownBundle.users, post.authorId);
    const isVb = post.authorId === config.vb_user_id || author.username.toLowerCase() === config.vb_username.toLowerCase();
    if (!isVb) continue;
    const parentId = String(post.referenced.find((item) => item.type === "replied_to")?.id || "");
    if (!parentId && !post.inReplyTo) continue;
    const parent = parents.get(parentId);
    const parentText = parent?.text?.trim() || "";
    if (!parentId || !parentText) {
      skipped.push({ reply_id: post.id, reason: "original post has no text" });
      continue;
    }
    const them = userOf(ownBundle.users, post.inReplyTo || parent.authorId);
    const selfReply = them.id === config.vb_user_id || them.username.toLowerCase() === config.vb_username.toLowerCase() || parent.authorId === config.vb_user_id || post.inReplyTo === config.vb_user_id;
    if (selfReply) {
      skipped.push({ reply_id: post.id, reason: "self-reply" });
      continue;
    }
    vbReplies.push({
      reply_id: post.id,
      reply_text: post.text,
      reply_created_at: post.createdAt,
      reply_url: `https://x.com/${config.vb_username}/status/${post.id}`,
      in_reply_to_post_id: parentId,
      in_reply_to_user_id: post.inReplyTo || parent.authorId || "",
      author: { id: them.id, username: them.username, name: them.name },
      original_post: { id: parentId, text: parentText, url: parent.text ? `https://x.com/${them.username || "i"}/status/${parentId}` : "" },
    });
  }
  const repliesToVb = [];
  for (const post of replyBundle.posts) {
    const author = userOf(replyBundle.users, post.authorId);
    if (!author.username || author.id === config.vb_user_id || author.username.toLowerCase() === config.vb_username.toLowerCase()) continue;
    repliesToVb.push({
      post_id: post.id,
      text: post.text,
      created_at: post.createdAt,
      url: `https://x.com/${author.username}/status/${post.id}`,
      author: { id: author.id, username: author.username, name: author.name },
      in_reply_to_post_id: String(post.referenced.find((item) => item.type === "replied_to")?.id || ""),
      conversation_id: post.conversationId,
    });
  }
  const since = vbReplies.map((item) => item.reply_id).sort().at(-1) || "";
  return {
    note: "",
    generated_at: generatedAt,
    cursor: { since_id: since },
    reads: [
      { tool: "get_users_posts", user_id: config.vb_user_id, pages: 1 },
      { tool: "search_posts_all", query: "to:VaibhavCreates is:reply", pages: 1 },
    ],
    read_count: 2,
    vb_replies: vbReplies,
    replies_to_vb: repliesToVb,
    skipped,
  };
}

function attachTaste(config, options) {
  if (config.taste) return config;
  const raw = options.tasteBody
    || (options.taste && fs.existsSync(options.taste) ? fs.readFileSync(options.taste, "utf8") : "");
  if (!raw) return config;
  try {
    return { ...config, taste: JSON.parse(raw) };
  } catch {
    return config;
  }
}

export function run(options) {
  const config = attachTaste(loadConfig(options.config), options);
  const now = options.now;
  const files = readDir(options.raw);
  const stamp = new Date(now).toISOString();
  const date = istDate(now);
  if (options.kind === "vb_sync") {
    const own = files.filter((file) => /vb-own-replies/.test(file.name));
    const back = files.filter((file) => /replies-to-vb/.test(file.name));
    const ownBundle = { posts: [], users: new Map() };
    const backBundle = { posts: [], users: new Map() };
    for (const file of own) {
      const bundle = readBundle(file.body);
      ownBundle.posts.push(...bundle.posts);
      for (const [id, user] of bundle.users) ownBundle.users.set(id, user);
    }
    for (const file of back) {
      const bundle = readBundle(file.body);
      backBundle.posts.push(...bundle.posts);
      for (const [id, user] of bundle.users) backBundle.users.set(id, user);
    }
    const payload = buildVbSync(ownBundle, backBundle, config, stamp);
    payload.reads[0].pages = own.length || 1;
    payload.reads[1].pages = back.length || 1;
    payload.read_count = (own.length || 1) + (back.length || 1);
    write(options.out, "vb_replies_sync.json", payload);
    return payload;
  }
  if (options.kind === "comments") {
    const vb = files.find((file) => /vb|vaibhav/i.test(file.name));
    const replies = files.find((file) => /repl/i.test(file.name));
    const comments = buildComments(vb ? readBundle(vb.body) : { posts: [], users: new Map() }, replies ? readBundle(replies.body) : { posts: [], users: new Map() }, config, now);
    const payload = { generated_at: stamp, comments };
    write(options.out, "my_post_comments.json", payload);
    return payload;
  }
  if (options.kind === "candidates") {
    const pass = files.filter((file) => /^posts-/.test(file.name));
    const bundles = pass.map((file) => readBundle(file.body));
    const pool = scoreAuthors(bundles, config, now);
    const payload = { generated_at: stamp, date, pool };
    write(options.out, "network5_pool.json", payload);
    return payload;
  }
  const searches = files.filter((file) => !/^posts-/.test(file.name) && !/repl|vb|vaibhav/i.test(file.name));
  const pool = scoreAuthors(searches.map((file) => readBundle(file.body)), config, now);
  const candidates = pool.slice(0, config.pass2_candidates).map((person) => ({ user_id: person.user_id, username: person.username }));
  write(options.out, "candidates_for_pass2.json", { generated_at: stamp, date, users: candidates });
  const payload = { generated_at: stamp, date, pool };
  write(options.out, "network5_pool.json", payload);
  return payload;
}

function arg(name, fallback = "") {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] || fallback : fallback;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const kind = arg("kind");
  if (kind !== "network5" && kind !== "comments" && kind !== "candidates" && kind !== "vb_sync") {
    console.error("Usage: node scripts/network5/build-feed.mjs --kind network5|comments|candidates|vb_sync --raw <dir> --out <dir> --now <iso>");
    process.exit(1);
  }
  const tastePath = arg("taste") || path.join(process.cwd(), "data", "taste.json");
  const result = run({
    kind,
    raw: arg("raw"),
    out: arg("out"),
    now: arg("now"),
    config: arg("config") || undefined,
    taste: fs.existsSync(tastePath) ? tastePath : undefined,
  });
  const count = kind === "comments" ? result.comments.length : kind === "vb_sync" ? result.read_count : result.pool.length;
  console.log(`${kind}: ${count}`);
}
