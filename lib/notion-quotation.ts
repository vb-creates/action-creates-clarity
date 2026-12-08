type Row = Record<string, unknown>;
type Page = {id: string; r: string; text?: string};
const delimiters = [['"', '"'], ["“", "”"], ["'", "'"], ["‘", "’"]] as const;

function quotations(text: string) {
  // Apostrophes inside words are not quotation marks.
  const spans = /“([^”]+)”|"([^"]+)"|(?<![\p{L}\p{N}])‘(.+?)’(?![\p{L}\p{N}])|(?<![\p{L}\p{N}])'(.+?)'(?![\p{L}\p{N}])/gsu;
  return Array.from(text.matchAll(spans), match => {
    const before = text.slice(0, match.index).trimEnd();
    const after = text.slice(match.index + match[0].length);
    const leading = /@(\w+)(?:\s+(?:once\s+)?(?:wrote|writes|said|says|posted(?: the sentence)?))?\s*[:,]?$/i.exec(before);
    const trailing = /^\s*(?:[—–-]|,?\s*(?:says|wrote|said))\s*@(\w+)/i.exec(after);
    return {words: match.slice(1).find(Boolean)!, authors: [leading?.[1], trailing?.[1]].filter((a): a is string => !!a)};
  });
}
type Quote = ReturnType<typeof quotations>[number];

function linkedQuote(passage: string, url: string, words: string) {
  const gap = /^[ \t]*(?:[—–:,-][ \t]*)?(?:\r?\n[ \t]*)?/;
  for (let at = passage.indexOf(url); at >= 0; at = passage.indexOf(url, at + url.length)) {
    if (at && !/[\s(<"'“]/.test(passage[at - 1])) continue;
    const after = passage.slice(at + url.length);
    if (after && !/^(?:[\s<>"'()[\]{},;!?]|\.(?:\s|$))/.test(after)) continue;
    const next = after.replace(gap, "");
    const previousLine = passage.slice(0, at).trimEnd().split(/\r?\n/).pop()?.trim();
    if (delimiters.some(([open, close]) => {
      const literal = open + words + close;
      return next.startsWith(literal) || previousLine === literal;
    })) return true;
  }
  return false;
}

export function quotationIssue(result: Row, refs: Row[], claims: Row[], pages: Page[]): string {
  const cited = refs.flatMap(ref => {
    const page = pages.find(p => p.id === ref.id && p.r !== "f");
    if (!page?.text) return [];
    const url = typeof ref.origin_url === "string" ? ref.origin_url : "";
    const owner = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/([a-z0-9_]+)\/status\/\d+(?:[/?#]|$)/i.exec(url)?.[1];
    return [{id: page.id, passage: page.text ?? "", url, owner, label: String(ref.label)}];
  });
  if (!cited.length) return "";
  const issue = "The third-party quotation or credited author does not match the cited original in the supplied Notion passage.";
  function matches(quote: Quote, ref: typeof cited[number]) {
    if (ref.url && !linkedQuote(ref.passage, ref.url, quote.words)) return false;
    if (ref.owner) return quote.authors.every(a => a.toLowerCase() === ref.owner!.toLowerCase());
    // When no post URL identifies the author, require the source itself to
    // attest the credited handle alongside the quotation.
    if (!ref.url && quote.authors.length) {
      for (const match of ref.passage.matchAll(/https:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w+)\/status\/\d+/gi)) {
        if (quote.authors.every(a => a.toLowerCase() === match[1].toLowerCase()) && linkedQuote(ref.passage, match[0], quote.words)) return true;
      }
    }
    return quotations(ref.passage).some(q => q.words === quote.words && quote.authors.every(a =>
      q.authors.some(b => b.toLowerCase() === a.toLowerCase())));
  }
  for (const ref of cited) {
    if (ref.owner && Array.from(ref.label.matchAll(/@(\w+)/g)).some(m => m[1].toLowerCase() !== ref.owner!.toLowerCase())) return issue;
  }
  const visible = [result.sample, result.caption, result.card_headline, result.card_body, result.card_footer]
    .filter((s): s is string => typeof s === "string").flatMap(quotations);
  const independent = new Set<string>();
  const external = new Set<string>();
  for (const claim of claims) {
    if (!Array.isArray(claim.by) || typeof claim.text !== "string") continue;
    const by = claim.by;
    const sources = cited.filter(ref => by.includes(ref.id));
    for (const quote of quotations(claim.text)) {
      if (sources.length) {
        const supported = sources.filter(ref => matches(quote, ref));
        const occurrences = visible.filter(q => q.words === quote.words);
        if (!occurrences.length || !occurrences.every(q => supported.some(ref => matches(q, ref)))) return issue;
        external.add(quote.words);
      } else if (by.length && claim.type !== "framing") {
        independent.add(quote.words);
      }
    }
  }
  const origins = cited.filter(ref => ref.url);
  for (const quote of visible) {
    if (external.has(quote.words)) continue; // Already checked against this claim’s specific sources.
    if (independent.has(quote.words) && !quote.authors.length) continue;
    // Once the cited quotation is accounted for, unrelated uncredited phrases
    // in the same draft do not inherit its attribution.
    if ((quote.authors.length || origins.length && !external.size) && !cited.some(ref => matches(quote, ref))) return issue;
  }
  return "";
}
