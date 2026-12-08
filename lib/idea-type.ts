import { IDEA_TYPES, type IdeaType } from "./study-v42-quality";

export { IDEA_TYPES, type IdeaType };

const PRODUCT = /(?:[$€£₹]\s*\d|\b\d+(?:\.\d{2})?\s*(?:usd|dollars?)\b|\byou get\b|\b(?:tool|tools|app|apps|feature|features)\b)/iu;
const PRACTICAL = /\bhow to\b|\bhow i\b|\bsteps?\b|\bsplit(?:ting)? (?:the |my |your )?day\b|\b(?:creative|managerial) batch(?:es)?\b|\bbatch(?:ing|es)? (?:the |my |your )?(?:day|work|morning)\b|(?:^|\n)\s*(?:write|make|build|turn|use|start|try|open|share|post|cut|keep)\b/iu;
const STORY = /\b(?:when i|i used to|years? ago|months? ago|weeks? ago|i once|the first time i|last (?:week|month|year)|i remember|yesterday i)\b/iu;
const CONTRARIAN = /\bmost people\b|\bstop\b|\bisn['’]t\b/iu;
const OBSERVATIONAL = /\bi noticed\b|\bpeople who\b|\b(?:willingness to )?change your mind\b|\bchanging (?:your|their) mind\b/iu;
const EMOTIONAL = /\b(?:feel|feels|feeling|feelings|felt|strange|stranger|strangest|afraid|lonely|loneliness)\b/iu;
const REFLECTIVE = /\bwhat it means\b|\bi['’]?ve been thinking\b|\?/u;

export function classifyIdeaType(subject: string, anchor = ""): IdeaType {
  const text = `${subject}\n${anchor}`.toLowerCase();
  if (PRODUCT.test(text)) return "product";
  if (PRACTICAL.test(text)) return "practical";
  if (STORY.test(text)) return "story";
  if (CONTRARIAN.test(text)) return "contrarian";
  if (OBSERVATIONAL.test(text)) return "observational";
  if (EMOTIONAL.test(text)) return "emotional";
  if (REFLECTIVE.test(text)) return "reflective";
  return "reflective";
}
