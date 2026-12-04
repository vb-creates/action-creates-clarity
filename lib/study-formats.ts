export const studyFormats = {
  short_post: { label: "Short X post", study: "Short post" },
  long_post: { label: "Long X post", study: "Long post" },
  article: { label: "X Article", study: "Article" },
  thread: { label: "Thread", study: "Thread" },
  image_post: { label: "Image with accompanying post", study: "Image post" },
  video_script: { label: "Video with accompanying post", study: "Video" },
} as const;

export type StudyFormat = keyof typeof studyFormats;
export const formatIds = Object.keys(studyFormats) as StudyFormat[];
export function originalFormat(studyLabel:string) {
  return formatIds.find(key => studyFormats[key].study === studyLabel);
}

// Structured outputs stay in one editable Markdown field on the existing feed.
const sections: Partial<Record<StudyFormat,string[]>> = {
  article: ["Title options","Central argument","Article body","Cover concept"],
  image_post: ["Visual concept","Image prompt","Accompanying post"],
  video_script: ["Hook","Spoken script","Shot list","Suggested visuals","Accompanying post"],
};

export function completeOutput(format:string, sample:string):boolean {
  if (!Object.hasOwn(studyFormats,format)) return false;
  if (format==="thread") {
    const posts=sample.trim().split(/\n\s*\n(?=\d+[.)]\s)/);
    return posts.length>=2 && posts.every((p,i)=>new RegExp("^"+(i+1)+"[.)]\\s+\\S").test(p));
  }
  if (format==="long_post") return sample.trim().split(/\n\s*\n/).length>=2;
  const headings=sections[format as StudyFormat];
  if (!headings) return Boolean(sample.trim());
  const found=[...sample.matchAll(/^## (.+?)\s*$/gm)];
  if (found.length!==headings.length) return false;
  return found.every((m,i)=>{
    const content=sample.slice(m.index!+m[0].length,found[i+1]?.index).trim();
    if (m[1]!==headings[i] || !content) return false;
    if (m[1]==="Title options") return content.split(/\n/).filter(line=>line.trim()).length>=2;
    return m[1]!=="Article body" || /^### \S/m.test(content);
  });
}
