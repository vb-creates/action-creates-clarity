// Only these public category IDs may cross the discovery webhook.
// Broad labels describe subjects, independent of a candidate's profession.
export const topics = [
  { id: "identity", pillar: "yourself", label: "Identity and attachment", terms: ["identity", "self-worth", "attachment to outcomes", "fear of failure", "status anxiety", "self-image", "detachment"] },
  { id: "philosophy", pillar: "yourself", label: "Philosophy and meaning", terms: ["meaning of life", "philosophy", "free will", "practical ethics", "stoicism", "bhagavad gita", "osho"] },
  { id: "behavior", pillar: "yourself", label: "Psychology and behavior", terms: ["psychology", "human behavior", "cognitive bias", "social comparison", "motivation", "habits", "social norms"] },
  { id: "learning", pillar: "yourself", label: "Learning and curiosity", terms: ["curiosity", "how we learn", "deliberate practice", "learning by doing", "mental models", "learning curve", "trial and error"] },
  { id: "attention", pillar: "yourself", label: "Attention and awareness", terms: ["attention", "meditation", "mindfulness", "awareness", "distraction", "concentration"] },
  { id: "creativity", pillar: "audience", label: "Creativity and craft", terms: ["creativity", "creative work", "creative process", "creative practice", "taste", "artistic process", "storytelling"] },
  { id: "conversation", pillar: "audience", label: "Conversation and connection", terms: ["good conversation", "asking questions", "listening", "trust", "disagreement", "friendship", "social connection"] },
  { id: "expression", pillar: "audience", label: "Language and expression", terms: ["writing to think", "self-expression", "language shapes", "finding your voice", "explaining ideas", "meaning of words"] },
  { id: "belief", pillar: "audience", label: "Belief formation", terms: ["changed my mind", "beliefs", "belief formation", "groupthink", "social proof", "motivated reasoning", "intellectual humility"] },
  { id: "technology", pillar: "business", label: "AI, agency and judgment", terms: ["generative ai", "human judgment", "ai agents", "artificial intelligence", "cognitive offloading", "machine intelligence", "human agency"] },
  { id: "economics", pillar: "business", label: "Economics and incentives", terms: ["economics", "incentives", "opportunity cost", "scarcity", "economic value", "labor market", "coordination problem"] },
  { id: "enterprise", pillar: "business", label: "Entrepreneurship and experimentation", terms: ["entrepreneurship", "business model", "customer discovery", "cost of failure", "first customer", "experimentation", "market demand"] },
  { id: "independence", pillar: "business", label: "Money, autonomy and time", terms: ["financial independence", "time freedom", "financial freedom", "enough money", "wealth", "autonomy", "price of freedom"] },
];

export const pillars = ["yourself", "audience", "business"];
const byId = new Map(topics.map(topic => [topic.id, topic]));
const exact = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const compiled = topics.map(topic => ({ topic, terms: topic.terms.map(term =>
  [term, new RegExp(`(?:^|[^\\p{L}\\p{N}])${exact(term)}(?:$|[^\\p{L}\\p{N}])`, "iu")]) }));

export function matchTopics(text) {
  return compiled.flatMap(({ topic, terms }) => {
    const matched = terms.filter(([, re]) => re.test(text)).map(([term]) => term);
    return matched.length ? [{ topic, matched }] : [];
  });
}

/** @type {Array<[string, RegExp]>} */
const signals = [
  ["Explains a mechanism or consequence", /\b(?:because|which means|as a result|this leads to|this explains|the reason|that is why|so that|which makes|depends on|therefore)\b/iu],
  ["Examines a distinction or trade-off", /\b(?:trade[ -]?offs?|whereas|rather than|instead of|the difference|on the other hand|even though|but when|only if|at the cost of|however)\b/iu],
  ["Reflects on an example or a changed view", /\b(?:for example|in my experience|i tested|i observed|i noticed|i used to think|i changed my mind|i assumed|what surprised me|when i tried|in one experiment|after (?:a|two|three|six) months?)\b/iu],
  ["Raises a specific question", /(?:^|[.!]\s+|\n)\s*(?:how|why|under what|what would|what happens|what makes|when does|where does)\b[^.!?]{25,180}\?/iu],
];
const promotion = /\b(?:dm me|link in (?:my )?bio|sign up (?:here|now)|buy now|buy my|enrol+l? in my|get early access|subscribe to my|use (?:my|this) code|spots left)\b|\bcomment ['"“]/iu;

const cleanPost = text => String(text || "").replace(/https?:\/\/\S+|[@#][\p{L}\p{N}_]+/gu, " ").trim();

/** Screen what the post is doing. Keep first-hand lessons and analysis of institutions eligible. */
export function excludedConversation(text) {
  const body = cleanPost(text);
  if (promotion.test(body)) return true;
  const grievance = /\b(?:remains? silent|ignores?|no response|customer service|support ticket|refund|warranty|boycott|customer(?:'|’)s.{0,36}struggle)\b/iu;
  const remedy = /\b(?:customer[s]?|complaint|service|refund|delivery|order|support|warranty)\b/iu;
  const vendorAppeal = /@\w+|\b(?:boycott|refund|support ticket|warranty|no response)\b/iu;
  if (grievance.test(body) && remedy.test(body) && vendorAppeal.test(text)) return true;
  const office = /\b(?:election|manifesto|president|prime minister|governor|public office|public funds)\b/iu;
  const headline = /\b(?:has now defended|just (?:said|announced|endorsed|defended))\b/iu;
  const gossip = /\b(?:unusually close friendship|public (?:really )?needs? to know|whose side)\b/iu;
  // An impersonal explanation can involve government. A reaction to a political
  // personality or a generic candidate checklist needs more to show intellectual fit.
  const analysis = /\b(?:because|which means|this explains|rather than|trade[ -]?off|incentive[s]?|in my experience|i (?:tested|noticed|observed))\b/iu;
  return (headline.test(body) && gossip.test(body)) || (office.test(body) && !analysis.test(body));
}

/** @param {string} text @param {Record<string, number>} focus */
export function assessConversation(text, focus = {}) {
  const body = cleanPost(text);
  if (excludedConversation(text) || (body.match(/\p{L}+/gu) || []).length < 16) return null;
  const moves = signals.filter(([, pattern]) => pattern.test(body)).map(([label]) => label);
  if (!moves.length) return null;
  const fit = matchTopics(body).map(hit => ({
    ...hit, points: Math.min(2, hit.matched.length) * 3 + Math.max(0, Math.min(3, Number(focus[hit.topic.id]) || 0)),
  })).sort((a, b) => b.points - a.points);
  if (!fit.length) return null;
  const { topic, matched, points } = fit[0];
  const questionOnly = moves.length === 1 && moves[0] === "Raises a specific question";
  // A question may be a useful starting point, with a lower signal than a developed thought.
  return { topic, matched, moves, score: points + (questionOnly ? 5 : 12) };
}

const termsIn = text => new Set(cleanPost(text).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);

/** Independent posts are separate conversations with materially different wording. */
export function independentConversation(primary, comparison) {
  if (primary.id === comparison.id || (primary.thread && primary.thread === comparison.thread)) return false;
  const a = termsIn(primary.text), b = termsIn(comparison.text);
  const overlap = [...a].filter(word => b.has(word)).length;
  return Math.min(a.size, b.size) > 0 && overlap / Math.min(a.size, b.size) < 0.65;
}

export const defaultFocus = ["identity", "philosophy", "learning", "creativity", "conversation", "belief", "technology", "economics", "enterprise"];

export function searchPlan(ids = defaultFocus) {
  const unique = [...new Set(ids)];
  const chosen = unique.length === 9 && unique.every(id => byId.has(id)) &&
    pillars.every(pillar => unique.filter(id => byId.get(id).pillar === pillar).length === 3) ? unique : defaultFocus;
  return chosen.map(id => {
    const topic = byId.get(id);
    const query = "(" + topic.terms.map(term => `"${term}"`).join(" OR ") + ") -is:retweet -is:reply lang:en";
    return { tool: "search_posts_all", raw: `search-${topic.pillar}-conversation-${id}.json`, args: {
      query, max_results: 25, sort_order: "relevancy", start_time: "{{start_time}}",
      expansions: "author_id", "user.fields": "username,name,description,public_metrics,profile_image_url",
      "post.fields": "text,created_at,conversation_id,public_metrics,author_id,lang",
    } };
  });
}
