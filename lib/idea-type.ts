import { IDEA_TYPES, type IdeaType } from "./study-v42-quality";

export { IDEA_TYPES, type IdeaType };

const PRODUCT = /(?:[$€£₹]\s*\d|\b\d+(?:\.\d{2})?\s*(?:usd|dollars?)\b|\byou get\b|\b(?:tool|tools|app|apps|feature|features)\b)/iu;
const PRACTICAL = /\bhow to\b|\bhow i\b|\bsteps?\b|\b(?:divid(?:e|ed|ing)|split(?:ting)?)\b[^.\n]{0,80}\bday\b[^.\n]{0,80}\b(?:batch(?:es)?|blocks?|hours?)\b|\bsplit(?:ting)? (?:the |my |your )?day\b|\b(?:creative|managerial) batch(?:es)?\b|\bbatch(?:ing|es)? (?:the |my |your )?(?:day|work|morning)\b|(?:^|\n)\s*(?:write|make|build|turn|use|start|try|open|share|post|cut|keep)\b/iu;
const STORY = /\b(?:when i|i used to|years? ago|months? ago|weeks? ago|i once|the first time i|last (?:week|month|year)|i remember|yesterday i)\b/iu;
const CONTRARIAN = /\bmost people\b|\bstop\b|\bisn['’]t\b/iu;
const OBSERVATIONAL = /\bi noticed\b|\bpeople who\b|\b(?:willingness to )?change your mind\b|\bchanging (?:your|their) mind\b/iu;
const EMOTIONAL = /\b(?:feel|feels|feeling|feelings|felt|strange|stranger|strangest|afraid|lonely|loneliness)\b/iu;
const REFLECTIVE = /\bwhat it means\b|\bi['’]?ve been thinking\b|\?/u;

function cues(text: string): IdeaType | undefined {
  const value = text.toLowerCase();
  if (!value.trim()) return;
  if (PRODUCT.test(value)) return "product";
  if (PRACTICAL.test(value)) return "practical";
  if (STORY.test(value)) return "story";
  if (CONTRARIAN.test(value)) return "contrarian";
  if (OBSERVATIONAL.test(value)) return "observational";
  if (EMOTIONAL.test(value)) return "emotional";
  if (REFLECTIVE.test(value)) return "reflective";
}

export function classifyIdeaType(subject: string, anchor = ""): IdeaType {
  return cues(subject) || cues(anchor) || "reflective";
}
