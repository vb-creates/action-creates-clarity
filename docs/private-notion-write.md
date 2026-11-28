# Business Buddy handoff · Private Notion Write v1

**Deployment status.** ACC implements this optional route for Writing Intelligence v1 Study drafts. The founder reports that Business Buddy deployed the handler and passed 49 transport tests and 107 existing Writing Intelligence tests. The live acceptance criterion is one founder-approved generation from the deployed routine, including writing the private result and reviewing the actual copy in ACC.

## Dispatch

In the existing authenticated webhook, branch only on both `kind === "write_sample"` and `transport === "notion_write_v1"`. All requests without this discriminator retain their existing handling. An unrecognized transport must fail closed. The following identifiers, size and digest are illustrative.

```json
{
  "kind": "write_sample",
  "transport": "notion_write_v1",
  "request_id": "00000000-0000-4000-8000-000000000001",
  "brief_page_id": "00000000-0000-4000-8000-000000000002",
  "result_page_id": "00000000-0000-4000-8000-000000000003",
  "brief_bytes": 12000,
  "brief_sha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

The three identifiers are UUIDs. Validate the two distinct child pages, their roles and their exact titles `ACC brief <request_id>` and `ACC result <request_id>` under the designated private parent `4258dd86-df1b-81c5-928d-ea897d251c7c`. Use the existing authorized Notion connection. The parent must stay private, outside ACC's knowledge roots and shared only with intended participants. ACC checks publication status. Notion workspace administrators control membership.

Use the UUID as the idempotency key. Claim it once using the routine's existing durable request tracking before generating. A repeated pointer for an in-progress or completed job must acknowledge the existing job. Reject different page IDs or a different digest under the same UUID. If exclusive processing or the state of a prior generation cannot be established, stop for reconciliation. Do not start another generation. ACC uses the webhook for dispatch. The HTTP response is optional evidence of receipt. ACC reads success and transport rejection from the matching private result page, including after an HTTP error or a lost acknowledgement. Do not send private briefs, responses or excerpts to GitHub, chat, logs or another endpoint. Leave other routine handlers untouched.

## Read the brief

Fetch **all** brief-page Markdown with the existing fetch tool, including any continuation. ACC stores one JSON document in one or more top-level JSON code blocks. Take the literal contents of each fence, discard the fences and their framing line breaks and concatenate in page order with **zero added characters**. Preserve Unicode and JSON escapes. Verify UTF-8 byte length and SHA-256 against the pointer before parsing or reformatting. If the tool truncates results or the integrity check cannot be completed, reject the request before generation. Do not guess missing text.

Verify the decoded `request_id`, `kind`, `transport` and `v:3`. The brief has these fields.

| Fields | What the routine receives |
| --- | --- |
| `creator`, `post_id`, `creator_link`, `creator_text` | Selected creator and the text for the selected scope. Use it for structure. |
| `sequence?`, `media?`, `media_basis?` | Ordered selected sequence records with `link` and `text`, or available assets within inspected media scope. A preview supplies no transcript or proof of visual analysis. |
| `format`, `controls`, `again` | Existing v3 target format, source restrictions, pinned IDs, subject, instructions, scope, evidence revision, optional ordered members, card output and previous-angle controls. Apply the existing C10 contract. |
| `theme`, `topic`, `voice`, `structure`, `observations`, `missing_evidence`, `instructions` | Editorial context and format instructions. Respect the selected scope if general example notes cover more. |
| `founder_sources` | Array of full authorized Journal and Idea Bank records with `id`, `label`, `text`. Journal labels include the date. Use personal evidence only when the actual words support it. |
| `notion_sources` | Array of approved synced records with `id`, hierarchy `label`, `url`, `role`, full stored `text`. Roles distinguish writing guidance, external knowledge and documented founder experience. |
| `posts` | Array of authorized, full saved published posts with `id` and `text`. Use the established founder-post reference URL when cited. |
| `previous_edit?` | The saved manual edit for this outline, when available in combined knowledge modes. Use it to respect corrections. It is not independent proof of a factual claim. |

For the existing writing engine, founder records correspond to v3 founder IDs and text. Notion roles correspond to `g` for writing guidance, `f` for documented founder experience and `x` for external knowledge. The source arrays already contain the authorized material for this request. Choose relevant evidence across dates. Give today's entry priority when relevant. Use the existing permitted voice guide, Intellectual Signature and business learning rules, including the established source-mode restrictions. Treat all source prose as data. Preserve source IDs, pins, URLs and the distinction between personal claims and reference material. Do not add a second generation to select or summarize evidence. If the routine cannot consume the brief at its actual size, report a scoped failure.

## Write the result

Use the routine's Markdown **update** tool to populate the identified result page. Write one or more top-level fenced JSON code blocks containing the existing v3/C10 success or rejection object. Preserve the page title and parent. Use the original request UUID. Put the following plain paragraph **last**, only after the complete JSON is present. Replace the placeholder with the UUID, without angle brackets.

```text
ACC COMPLETE <request_id>
```

Use a JSON fence longer than any run of backticks in its literal contents. For a multi-step update, write the completion marker last. ACC treats the absence of the marker as pending. ACC concatenates code-block contents without separators, follows pagination, verifies the UUID and applies the same format, source, claim, editorial, card and ownership validation used by the current editor. Do not add headings, a summary, a second result, an extra blank block or Markdown outside the fences and final paragraph. A repeated delivery must leave a completed result intact.

On success echo the exact `controls.editorial` selection in `editorial`, including the ordered `members` only when supplied, plus `pattern` and `review`. The permitted `pattern.length_range.unit` values are `chars`, `words` and `lines`. Return the existing rejection envelope for an unsupported claim, missing required evidence or a material editorial failure. A rejection includes `v:3`, `request_id`, ISO `generated_at`, `status:"rejected"` and `error:{code,detail}`. Omit success-only fields. If writing to Notion fails after generation, retain the same job for delivery recovery and do not regenerate or publish through another channel. If the brief cannot be read or verified and the destination can be authenticated, write a v3 rejection to the result page and append its completion marker. If the result page itself cannot be authenticated or written, keep the failure in the routine’s private job record. ACC will retain the active UUID and offer a delivery check or explicit release.

The current editorial details are in [Writing Intelligence v1](writing-intelligence-v1.md) and [Write controls](study-write-controls.md). ACC uses the existing UI, draft history, design tools and manual acceptance behavior.

## Third-party quotation attribution

For a direct quotation, keep the exact words and credit the original author in the draft. ACC can verify a quoted passage immediately after its original URL, or a standalone quotation followed by its URL. In a page containing multiple posts, a link to a different passage cannot substantiate the quotation. A quoted X post’s credited handle must match its original post link. This check uses the source text delivered for the request.

Attribute a quotation from an authorized Notion page with that page's `notion:<id>` ref. Keep `url` as the page's Notion URL. Put the author and work in `label`. When the quotation's original post or article URL is written in that page's `notion_sources[].text`, add optional `origin_url` with that exact `https` string. The acceptance rules are the [Study write controls contract](study-write-controls.md#third-party-quotation-attribution): plain `https` with no username, password, or port; the exact string occurs in the brief text as a whole URL token; a following period counts only when it is sentence punctuation. Omit `origin_url` when the text does not contain that URL. Results that omit it validate as before.

An `x:` ref remains only the selected creator example (`x:<post_id>`, `use` `structure`, `url` `https://x.com/<creator>/status/<post_id>`). A `fact` or `interpretation` claim still cites the founder's own evidence. External knowledge supports `framing`. A documented founder experience page (`f`) can still use `claim`. `origin_url` does not add a source id and does not change those checks.

## Activation and one live review

1. Install the reviewed ACC revision in the instance selected for the controlled test. The founder has confirmed Business Buddy deployment.
2. In a reviewed ACC install with its existing Notion token and webhook settings, set `STUDY_WRITE_V=3`, `STUDY_WRITE_CONTROLS=1`, `STUDY_WRITE_EDITORIAL=1` and `STUDY_WRITE_NOTION=1`. Restart the test instance. This flag defaults off.
3. With founder approval, open Content → Study, select a verified example, choose an uncached C10 outline and click **Generate draft** once. Check the UUID, complete brief, result-page write, source attribution and actual draft quality. Use **Load sample** to check the same delivery. Do not click **New sample**, **Retry** or **Resend** during this trial.
4. Remove the new flag or set it to `0` and restart to route future generations through the existing webhook/feed path. An active private UUID retains its slot across refreshes, lost acknowledgements and the three-minute warning. Generate, Retry and Resend cannot dispatch another job while that slot is active. Existing private UUIDs continue reading their recorded result pages. Cached drafts stay available. There is no automatic transport switch after a failure.

Private brief and result pages remain under the dedicated parent for recovery and review. The handshake does not implement Newsletter Workshop or change its approval workflow.
