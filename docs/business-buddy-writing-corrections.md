# Business Buddy writing corrections

Apply this handoff to the existing writing handler only. Keep the webhook, Notion private parent, request IDs, page identities, hash check, job claim, result marker and recovery behavior. Keep the existing Study discovery, People, comments, feeds and publishing behavior. Preserve every prior result and job. These changes require no live test during installation.

## Replace the Write routing preamble

Replace both introductory paragraphs numbered `10. write_sample job` with the following one paragraph. Keep the legacy request-validation and response paragraphs under it, but label them **Legacy only**.

> For kind `write_sample`, route in this order. A valid `notion_write_v1` pointer with a `purpose` key goes only to N-article. A valid `notion_write_v1` pointer without that key goes only to N. Reject any other transport before generation. A direct request with `v:3` and controls goes only to A-controls. Any other direct request with `v:3` goes only to A. Only a request without v3 or a transport can use legacy handling. A legacy `study_draft` uses B-new when the existing mode file explicitly opts into B-new, or Write v2 otherwise. A request without `study_draft` uses classic Write. The legacy pattern, flow and v2 paragraphs apply only to those legacy branches. Never continue into them after choosing N, N-article, A-controls or A, including after an error. Make no X reads while writing.

Leave the individual branch transport commands and response shapes in place. In Branch A and A-controls, replace the theme-fallback instruction with: “An explicitly empty `theme` is intentional. Leave it empty and choose a tension in the authorized evidence. Do not read `newsletter-context.md` or replace the selected subject with a weekly theme.” The legacy branches keep their original behavior. Use the same request ID for a repeated delivery and acknowledge it without generating again.

## Insert this block in Branch N

Insert after brief integrity validation and before the single model write. This block applies when the private v3 brief includes the string `founder_voice`. Earlier briefs continue under their original contract.

> Use the v3/C10 envelope and the saved editorial scope, evidence revision and exact ordered members. This block takes precedence over older writing instructions about themes, examples, form and voice. It does not override claim attribution, source permissions, completion protocol or delivery validation. The founder's explicit `controls.instructions` and selected subject or source lead. An empty `theme` is deliberate. Do not open or substitute `newsletter-context.md`, a weekly theme, or a creator's topic. `project_context` gives the current direction when relevant and does not require every draft to be about that project.
>
> First identify one tension or consequential question in authorized material. Develop an original argument that connects evidence and explains a mechanism, a trade-off, a counterexample or a practical implication. Prefer the founder's actual positions and work. Past numbers and anecdotes are available evidence when they genuinely establish the point. Do not reuse them as default material. Compare the argument with the supplied published posts and explored arguments. A rephrased conclusion is still a repeated argument.
>
> Choose the form after the argument. Use `method_reference.writing_methods` as the method guide and select one method or plain writing. Use `founder_voice`, the current founder voice guide, `method_reference.voice_long_form` where relevant and admissible saved corrections as voice evidence. If a method or voice excerpt is empty, read the corresponding existing synced snapshot or voice guide. These are craft references and never establish a founder fact. External evidence can support an attributed inference, with observation and inference clearly distinguished. A founder experience requires authorized founder evidence.
>
> Study the supplied `creator_text` and selected `sequence` for the intellectual job of each move. A note saying the breakdown is unavailable means study the supplied original material directly. Borrow a device only when it improves this argument. Prefer plain writing when it does not. The creator contributes craft, never the topic, experiences or claim. For textual scopes, every `moves[].creator_line` must be a continuous verbatim excerpt within one selected text, at most 80 Unicode characters, without ellipsis inserted by the writer. Return `moves:[]` if no device was used and explain the choice in `editorial.pattern.override`. For inspected media, describe only material actually supplied in the requested scope. Use only `chars`, `words` or `lines` for optional `editorial.pattern.length_range.unit`.
>
> Before delivering, revise within the same model write if the argument simply repeats a supplied belief, the claimed mechanism is missing in the actual copy, the comparison is unsupported, or the creator device makes the piece weaker. Review the final draft against the founder's feedback. When `writing_learning` is present, keep its existing review shape and quote an exact line where the selected feedback changed the writing. Separate audience response from the founder's editorial judgment. If a material defect remains or the authorized evidence cannot support a worthwhile draft, return the existing rejection envelope with a specific, actionable reason. Do not send placeholders, silently drop a source restriction or start a second model write.

## Install the staged article instructions

Use Business Buddy's 2026-11-30 staged `article-purposes-spec.md` and optional advisory handler patch from the founder-supplied handover. Apply its backup and hash checks before replacing the live files. The existing N-article branch already loads the spec at the correct path. Keep the existing article wire and result shapes. Correct the following stale instructions in the staged spec before installation.

1. **In section 5, replace the optional method-reference field description.**

   > `method_reference` is an optional craft reference with `writing_methods`, `voice_long_form` and `warnings`. The two excerpts are capped separately at 4,096 and 1,536 UTF-8 bytes. Treat either empty excerpt as missing and use the documented local fallback for that half. `content_strategy` and `strategy_context` provide editorial direction only. A current founder instruction, accepted decision or active project beats an older note. A warning indicates missing material and never supplies a fact.

2. **Append to sections 3 and 4 for topic suggestions and interviews.**

   > Start from the active educational project's reader problem, transformation and open questions, then connect the most useful new topic or follow-up to authorized founder material. Use a concrete contradiction, decision or unexplained result, and ask for missing evidence where it matters. Historical weekly themes do not guide topic discovery. Reach and replies can point to questions the reader cares about and do not establish subscriber attribution or writing quality.

3. **Append to sections 6 and 7 for drafting and revision.**

   > Use the supplied synthesis and accepted decisions to carry forward the central argument, its evidence and the reader transformation. Apply the founder's latest revision note to the selected material while preserving the rest. Write in his established register. Use the supplied long-form voice, methodology and strategy as guidance. Do not recast him as a beginner, invent evidence or fill a method's unused slots. Remove unresolved questions and gap placeholders from publishable copy. Recheck the argument and claims in the same model write.

Do not copy the handover or private source examples into GitHub. Use the existing offline handler validations after installing the changes. Keep the regular app on its existing revision until both sides are ready to test together. The first generation requires the founder's approval.
