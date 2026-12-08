import { studyTerms } from "./study-outline";

// Theme groups moved from study-knowledge-selection. The original nine stay
// the selection vocabulary. The later three are retrieval concepts only.
const ORIGINAL_THEMES = [
  "want wants wanting desire craving chasing enough contentment satisfied satisfaction scarcity",
  "poor poverty rich riches wealth money income savings freedom financial accumulation",
  "attention focus mind awareness meditation mindful stillness distraction concentration",
  "habit habits incentives incentive behaviour behavior bias motivation impulse",
  "philosophy meaning values wisdom judgement judgment ethics purpose",
  "psychology emotion emotions fear anxiety identity belief beliefs",
  "writing drafts editing revision sentences argument essays storytelling",
  "distribution audience reach replies published reposts engagement networking",
  "systems feedback constraints bottleneck loop workflow tradeoffs dependencies",
];
const RETRIEVAL_THEMES = [
  "audience followers follower subscribers readers community notice recommend",
  "trust trusted credibility relationship loyalty referral recommend care",
  "attention focus noticed ignored seen absence",
];

export const STUDY_THEMES = ORIGINAL_THEMES.map(studyTerms);
export const STUDY_CONCEPT_GROUPS = [...ORIGINAL_THEMES, ...RETRIEVAL_THEMES].map(studyTerms);

// A concept query is the subject's matched terms plus that group's terms.
export function conceptQueries(text: string, limit = 3): string[] {
  const direct = studyTerms(text);
  return STUDY_CONCEPT_GROUPS.filter(group => [...direct].some(term => group.has(term))).slice(0, limit).map(group => {
    const matched = [...direct].filter(term => group.has(term));
    const rest = [...group].filter(term => !matched.includes(term));
    return [...matched, ...rest].join(" ");
  });
}
