import { aiFromEnv } from "../lib/ai";
import { buildPostMessages, buildReplyMessages } from "../lib/prompts";

const checkIn = "The check-in screen took 40 seconds to load. Typing the note took 10 minutes. I replied to two people before writing.";
const theirPost = "Month 3 of building my AI notes app in public. Nobody cares about features. They care about the one moment it saved them time.";
const method = "One idea, a concrete scene from a real week, then the lesson. Do not copy anyone's wording.";

const postMessages = buildPostMessages({
  voice: "Open plain and literal. Fuller paragraphs. No contrast flip. No slogan closer.",
  method,
  checkIn,
  slots: ["07:30", "10:30"],
  performance: "No post results stored yet. Do not invent reach.",
  trends: "Rising: Naming the slow part of the build. Builders are getting replies when a post names one concrete delay.",
  sources: [{ title: "Today's check-in", excerpt: checkIn }],
});
const replyMessages = buildReplyMessages({
  voice: "Open plain and literal. No contrast flip.",
  method,
  handle: "meerabuilds",
  text: theirPost,
  points: ["Nobody cares about features.", "They care about the one moment it saved them time."],
});

const postPrompt = postMessages.map((message) => message.content).join("\n");
const replyPrompt = replyMessages.map((message) => message.content).join("\n");
const missing = [
  ["40 seconds", postPrompt],
  ["10 minutes", postPrompt],
  ["One idea", postPrompt],
  ["meerabuilds", replyPrompt],
  ["one moment it saved them time", replyPrompt],
].filter(([needle, hay]) => !String(hay).includes(String(needle)));

console.log("--- post prompt ---");
console.log(postPrompt);
console.log("--- reply prompt ---");
console.log(replyPrompt);
if (missing.length) {
  console.error("Prompt is missing fixture detail:", missing.map((pair) => pair[0]).join(", "));
  process.exit(1);
}

async function main(): Promise<void> {
  const ai = aiFromEnv();
  if (!ai.configured) {
    console.log("No OPENAI_API_KEY or ACC_AI_API_KEY. Prompts are grounded. Model call skipped.");
    return;
  }
  const post = await ai.complete(postMessages);
  const reply = await ai.complete(replyMessages);
  console.log("--- model post draft ---");
  console.log(post);
  console.log("--- model reply draft ---");
  console.log(reply);
  const invented = /10k followers|\$\d|as an AI/i;
  if (invented.test(post) || invented.test(reply)) {
    console.error("Model output invented a metric or broke character.");
    process.exit(1);
  }
}

main();
