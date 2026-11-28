# Business Buddy · Study writing controls v1

Proposed extension to the existing Write v3.4 routine. It is implemented on the ACC side and requires Business Buddy confirmation before live use. Keep the current webhook, issue name, voice guide, insight and verification stages. The default protocol is v2. Standard v3.4 requests omit `controls`. Only the isolated mock uses both `STUDY_WRITE_V=3` and `STUDY_WRITE_CONTROLS=1` during verification.

## Request

Keep `kind: "write_sample"`, `v: 3`, `request_id`, `creator`, `post_id`, `format`, optional `again`, `theme`, `topic`, `voice`, `notion` and `founder` with their current meanings. `format` selects the deliverable. Look up the verified creator example by handle and post ID. Use its actual rhetorical moves for structure only. The new optional object is:

| controls field | Contract |
|---|---|
| version | Required integer 1. Reject unsupported versions. |
| source | Required enum `auto, all, idea, journal, notion, posts, own`. Auto and all allow complementary evidence. The other values restrict factual material to the selected category plus an explicitly selected subject. All means relevant material across eligible categories. |
| idea | Optional `idea:<integer>`. Make the submitted matching founder idea the central subject. Enrichment must serve this idea. |
| journal, notion | Optional pinned `journal:<integer>` or `notion:<UUID>`. Use and cite the pinned evidence or reject. Use the submitted passage for a Journal ID. Retrieve an approved Notion page using its supplied ID and role. |
| subject | Only for own. Object with `id: "subject:<draft id>"` and verbatim `text`. Treat as a belief or idea. It alone can support an opinion, never an invented result. |
| posts | Optional list of up to three `post:<decimal X id>` identifiers for verified founder posts. Fetch from the existing founder-post cache. Cite the actual post URL. |
| instructions | Optional exact string, including whitespace and Unicode. Apply alongside selected evidence, structure and voice. Reject incompatible or unsafe-to-support instructions with an actionable explanation. |
| source_format | Present for cross-format adaptation. It uses the same six names as format. Adapt observed rhetorical moves into the target medium. |
| basis | Optional `written_only` or `transcript`. Analyse only verified accompanying writing in the first case. In the second, a genuine transcript permits analysis of spoken content but does not establish visual timing. Any proposed visual, scene or recording is a new creative suggestion. Never attribute missing visuals, article text, thread steps or speech to the creator. |
| output | `text_card` on new negotiated `image_post` requests. Use the finished-card branch below. Older pending requests continue using the contract they were sent with. |
| previous | On new variations when available, `{request_id, angle}` identifies the previous result and supplies a bounded summary of its insight. With `again:true`, develop a different argument; preserve the creator, subject and evidence choices. |

Allow an empty founder array with an eligible Notion page, verified published post or explicit new subject. At least one allowed source must underpin the draft. Keep personal experiences, beliefs, external knowledge, and form/voice guidance distinct. Never use external reference material as proof of personal achievement. Retain the existing editor-facing explanation, dropped claims and references. No paid reads on reopen, duplicate request or retry lookup. Treat repeated UUIDs idempotently.

## Response and editable formats

Echo the exact request UUID and format. Keep the existing v3 success/rejection envelope; add `controls_version: 1` on negotiated successes. `sources` contains the supplied IDs actually used, including the pinned subject and requested category. Notion/published-post sources must also have valid matching `refs`. Keep existing claim and URL checks. Never echo request bodies, raw Journal passages, source excerpts, private instructions or credentials in a GitHub feed. If a draft itself must disclose confidential material, decline shared-issue delivery and request a private delivery channel.

### Third-party quotation attribution

A `notion:` ref keeps that page's Notion URL in `url`. To attribute a third-party quotation found in the page, put the author and work in the existing `label` and add optional `origin_url` on that same ref. `origin_url` is the quotation's original `https` URL. Omit the key when there is no separate original URL. A result that omits it is validated exactly as before. Do not send `null` or `""`.

ACC accepts `origin_url` only when every rule below holds:

1. The ref `id` is `notion:<page id>` for a Notion source in this request.
2. The ref already satisfies the Notion ref rules. `url` is that page's Notion URL on `www.notion.so`, `notion.so`, `app.notion.com`, `www.notion.com`, or `notion.com`, and the path ends with the page id. `use` is `claim` only when the page role is documented founder experience (`f`). External knowledge and writing guidance keep `background`, `context`, `voice`, `structure`, or `insight`.
3. `origin_url` is one plain `https` URL: scheme `https`, empty username, empty password, and empty port.
4. The exact `origin_url` character string occurs in that source's brief text. Private Notion Write uses `notion_sources[].text`. ACC stores that same passage with the request and checks it when the result returns. Case, trailing slash, and percent-encoding are compared as written. ACC does not decode or trim the URL.
5. The match is a whole URL token. The character before it is the start of the text, whitespace, or one of `<>"'()[]{},;!?`. The character after it is the end of the text, one of those characters, or a period used as sentence punctuation. Sentence punctuation means the period is followed by the end of the text, whitespace, or one of those characters. A period followed by another URL character keeps the token going, so a shorter prefix of a longer URL fails.

These safeguards stay in force. `origin_url` does not relax them:

- An `x:` ref is the selected creator example: `id` is `x:<post_id>`, `use` is `structure`, and `url` is `https://x.com/<creator>/status/<post_id>`. A quoted post by someone else stays on the `notion:` ref.
- A `fact` or `interpretation` claim cites the founder's own evidence: a Journal id in `sources`, a documented founder experience page (`f`) with ref `use` `claim` or `insight`, or an eligible `post:`, `learning:`, or `signature:` ref. An external-knowledge or writing-guidance page supports claim type `framing`.
- `sources` and ref ids still match this request. Ref ids stay unique. One `notion:` ref carries at most one `origin_url`.

```json
{
  "id": "notion:11111111-1111-4111-8111-111111111111",
  "label": "Naval Ravikant, quoted post",
  "url": "https://www.notion.so/11111111111141118111111111111111",
  "use": "background",
  "origin_url": "https://x.com/naval/status/123"
}
```

The brief text for that page contains the exact string `https://x.com/naval/status/123`. A claim that rests on the quotation uses `"type": "framing"` and `"by": ["notion:11111111-1111-4111-8111-111111111111"]`.

When a ref or claim breaks these rules, ACC rejects the delivery and leaves the saved draft unchanged. The editor note names each failing ref id or `claims[n]`, the rule, and the correction. Several failures are joined with `; `. A result that omits `origin_url` is not asked to satisfy that rule.

Text formats return finished, editable UTF-8 Markdown in `sample`. A final text card uses named fields instead.

| format | sample |
|---|---|
| short_post | Complete standalone short post. |
| long_post | Developed standalone argument in multiple paragraphs, with a close. |
| thread | Two or more connected posts, consecutively numbered from 1, with blank lines between posts. |
| article | Exact H2 headings `Title options`, `Central argument`, `Article body`, `Cover concept`. At least two titles on separate lines. Under Article body provide the complete introduction, developed H3 sections and conclusion. |
| image_post | `controls.output === "text_card"` selects the structured final card. Preserve the original Markdown response for requests without that marker. |
| video_script | H2 headings `Hook`, `Spoken script`, `Shot list`, `Suggested visuals`, `Accompanying post`. A detailed demonstration outline can occupy the script section. |

The receiver rejects incomplete structured output; checking its shape does not measure editorial quality. Produce text/creative directions only. Do not generate media or publish. Use a matching v3 rejection with a useful code and detail when evidence is inadequate, a required source cannot be retrieved, or the deliverable would exceed the output budget.

## Smallest Business Buddy handler patch

Inside the existing v3 controls handler, add one branch when `format === "image_post" && controls.version === 1 && controls.output === "text_card"`. Run the existing voice, selected-subject, source, claim-verification and fresh-angle steps. Ask for an original finished caption, punchy card headline and usable card body. The creator supplies rhetorical structure only. Return these as top-level strings. Omit `sample` and planning sections entirely. A footer and alt text are optional. A constraint failure uses the existing matching rejection envelope with an actionable error code and detail.

The following fictional success illustrates the complete minimum envelope with optional footer and styling:

```json
{
  "v": 3, "controls_version": 1, "status": "ok",
  "request_id": "00000000-0000-4000-8000-000000000042",
  "generated_at": "2026-11-26T01:00:00.000Z",
  "draft_format": "image_post", "output_format": "image_post", "image_kind": "text_card",
  "caption": "A welcome email can start with one question. Give readers room to answer.",
  "card_headline": "Ask one question.",
  "card_body": "The reply can tell you what the next issue should cover.",
  "card_footer": "Saturday notes",
  "style": {"theme":"dark_card","ratio":"4:5","align":"left","emphasis":"headline_bold"},
  "sources": ["idea:2"], "refs": [], "claims": []
}
```

Use the actual request UUID, timestamp and evidence IDs. All fields under `style` are optional and their supported values are shown above. Apply the same factual checks to the caption, card, footer and alt text. Keep substantive claims in `claims` with supporting IDs. Use the existing published-post and Notion URL rules. When available, optional `pattern`, `moves`, `insight`, `context`, `dropped`, and short string fields `source_summary` and `evidence_notes` carry editorial metadata. The founder can open **How this was written** to read it locally. Opening that disclosure sends zero requests.

Use the same webhook and result issue. ACC renders the dark 4:5 portrait locally. This branch requires no rendering service, extra search or second generation.

## Retrieval and transport limits

The existing outliers v2 feed already supports distinct formats, full/excerpt state, ordered threads, article bodies, images, video previews, transcripts, analysis basis and missing flags. Preserve the verified long-text attestation. Return optional `article_title` on article rows; put an observed cover in `images` and identify its matching photo URL in optional `article_cover_url`. Supply article introduction, section sequence, argument/ending, or the relationship between written copy and visual evidence through existing analysis steps/presentation/teaching, only for inspected evidence. Keep verified text usable when media is missing. No need for another search routine.

The 2,048-byte budget applies to the exact serialized **input** webhook. It is a local measured operating budget. The output travels separately in the existing GitHub issue. Keep a complete JSON delivery under the existing feed convention of 60,000 characters, including analysis; never publish a clipped JSON body. The issue represents one latest delivery. If a result was replaced before ACC could read it and the writer has no retained result for that UUID, ACC can release the slot but cannot reconstruct the missing result.

ACC compacts optional context, never explicit instructions or the new subject. Selected idea text for negotiated requests stays intact. Larger private Journal histories cannot travel wholesale. Prefer already-approved Notion IDs, cached founder post IDs, and selected evidence passages. If the material is still insufficient for a complete article, request a narrower brief or an approved private source accessible to the writer. Do not upload private Journal material to a GitHub issue, or silently substitute a generic article. Any future private evidence transport would require separate approval.

ACC exports the rendered card locally as a 2160 × 2700 PNG. The writer supplies copy only. The X composer receives the accompanying caption, and the founder can attach the downloaded PNG manually.
