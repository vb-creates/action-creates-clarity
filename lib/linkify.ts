export type TextPart = { text: string; href?: string };

export function linkify(value: string): TextPart[] {
  const parts: TextPart[] = [];
  const pattern = /https:\/\/[^\s)]+/g;
  let cursor = 0;
  for (const match of value.matchAll(pattern)) {
    const index = match.index || 0;
    if (index > cursor) parts.push({ text: value.slice(cursor, index) });
    const href = match[0].replace(/[.,]+$/, "");
    parts.push({ text: href, href });
    cursor = index + match[0].length;
  }
  if (cursor < value.length) parts.push({ text: value.slice(cursor) });
  if (!parts.length) parts.push({ text: value });
  return parts;
}
