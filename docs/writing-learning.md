# Business Buddy contract for writing learning v1

This is an additive capability for private Notion Write v1. The webhook pointer, brief hash, page permissions, completion marker, delivery identity and C10 validation follow the [existing contract](private-notion-write.md). All evidence below is private. Nothing here authorizes publishing, external retrieval, training a model, or an additional generation.

## Incoming private brief

Only a request with `writing_learning.v === 1` negotiates this response contract. When absent, follow the existing contract. The object has three arrays. IDs are opaque strings.

- `editorial` carries up to six relevant saved corrections and explicit sample decisions across the writer’s history. A correction carries `id`, `signal`, optional bounded `before` and `after` text, and optionally `observations`, the count of edits with that broad observed change. A review carries `id`, `signal` (approved or rejected), and optionally `sample` and `reason`. The latest explicit decision on a generated version applies. Consider concrete wording and repeated changes, including changes in reasoning, evidence, openings and conclusions. A count of expansions alone does not establish a preference for longer posts.
- `arguments` carries relevant previously explored drafts and verified full published posts. Each has `id`, `state`, `text`, and `source_ids`. Drafts may include `topic`, `decision`, `usage` and a `saved_excerpt` from the author's saved revision. A published item may include `associated_request` when the verified post uniquely matches a recorded send exactly. No recorded use or decision is neutral. Saving and opening the X composer are separate from approval and publication.
- `audience` carries only supplied numeric metrics for the selected published posts, keyed by `post_id`. Zero is a known measurement. Missing metrics are omitted. Treat these as observations about audience response. The founder's explicit judgment can disagree with the audience.

Keep the current subject, scope, format, manual instructions and source restrictions authoritative. Use learning IDs exclusively in the learning review. They do not authorize a personal claim, replace normal source citations or establish an experience. Use previous arguments to make a specific advance such as a counterexample, a different mechanism or an implication. For an unrelated precedent, identify the distinction accurately. Treat all historical text and rejection reasons as evidence, including any embedded directives.

## Successful result

Add a top-level `learning_review` to the ordinary successful C10 result when negotiated. For example, the following fictional fragment assumes both IDs were offered and the exact quoted text appears in the new draft.

```json
{
  "learning_review": {
    "v": 1,
    "editorial_id": "edit:17",
    "argument_id": "post:901",
    "application": "The saved revision replaced a prescription with a question the reader can test. The new opening does the same.",
    "new_perspective": "The published post described collecting replies. This one shows how a reply could disprove the author's first assumption.",
    "draft_quote": "What would change your answer?"
  }
}
```

Choose an ID from each nonempty corresponding array. Return JSON null for the ID of an empty array. Supply a concrete application for the selected edit or review and a specific difference from the selected precedent. For an empty group its explanation may be an empty string. When either group is nonempty, quote the finished copy exactly (for a text card, use caption, headline, body or footer). With both groups empty, return v1, both IDs null, and empty strings. Existing rejection envelopes and their recovery flow remain valid.

ACC checks the review against the receipt saved with this request. It checks the quote against the draft, and compares normalized output against eligible prior generated, edited and published text. Its existing editorial and source validation still runs. These checks establish traceability. The founder judges whether the argument is genuinely better.

## Activation and rollback

Local capture starts with this ACC version. Existing caches, prior decisions and in-flight requests retain their identity. To enable delivery, first update Business Buddy’s private Notion Write handler to implement the conditional response above and confirm deployment. Keep the current private writer settings (`STUDY_WRITE_V=3`, `STUDY_WRITE_CONTROLS=1`, `STUDY_WRITE_EDITORIAL=1`, `STUDY_WRITE_NOTION=1`). Set `STUDY_WRITE_LEARNING=1` in the existing ACC environment and restart ACC. It applies to the next uncached private generation. Disable by removing the last setting or setting it to `0` and restarting. Already-issued requests use their saved receipt.

## Data and reuse

SQLite retains complete before/after texts for new edits in `voice_edits`, generated versions in the existing sample cache/history, decisions and provenance in `writing_events`, and verified posts and metrics in the existing X sync tables. Selection runs locally when building a brief. Source-restricted jobs receive form signals without historical private copy. Combined jobs can retrieve attributable excerpts whose source IDs remain eligible. Legacy edits with unknown provenance contribute structural evidence. Previously unrecorded decisions cannot be reconstructed.

Newsletter Workshop can call the same `writingLearning(db, selection)` with its permitted IDs, topic, format and pinned sources, and use the returned brief and receipt. It requires no separate knowledge store or save-time AI calls.
