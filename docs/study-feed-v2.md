# ACC Study feed v2

Integration contract for Business Buddy and ACC. This document describes the target behavior. Live delivery has yet to be verified.

## Trigger and selection

Use the existing ACC network batch + comments feed webhook. Dispatch only its outliers handler, on an explicit Find outlier posts click. No schedule or background refresh. The request body has three required fields:

```json
{"kind":"outliers","schema_version":2,"request_id":"00000000-0000-4000-8000-000000000042"}
```

The UUID above is illustrative. ACC generates one per new search. Reject malformed v2 requests before any X read. Reuse the result for a repeated UUID. Resolve the real accounts for Dan Koe (thedankoe), Tim Denning (Tim_Denning) and Alex Finn (AlexFinn), cache their verified account IDs and check the author of each returned post. Never broaden the search on an empty result. Select recent examples with observable structure, hooks, pacing, presentation or practical teaching. No topic whitelist, baseline requirement or minimum reach multiplier. Reuse unchanged examples and analysis. Opening a pattern in Write requires zero retrieval calls.

## Delivery envelope

Update the existing open issue titled `acc-feed/outliers.json`, labeled `acc-feed`, in `vb-creates/action-creates-clarity`. Use the existing authorized issue-update action. Its body is compact JSON without Markdown fences, under 60,000 characters. Select fewer complete examples if necessary. Never silently truncate evidence.

| Field | Requirement |
|---|---|
| schema_version | Required integer 2. |
| request_id | Required UUID echoed unchanged from the request. |
| generated_at | Required UTC ISO 8601 timestamp with milliseconds and Z. Revised deliveries have strictly increasing timestamps. An identical retry may retain its timestamp. |
| creator_results | Required array of exactly three objects, one per canonical handle. Each requires handle and status (ok or error). On error require a short error_code such as timeline_unavailable. Successful reads with no selected examples use ok. |
| rows | Required array, possibly empty. Each row belongs to a creator with status ok. Delivery is incremental. Absence never means deletion. |
| fixture | Optional boolean, default false. Reject true in production before replacing the cached file. |

## Row fields

| Field | Requirement and interpretation |
|---|---|
| id, handle, link | Required. X post ID as a decimal string, canonical allowlisted handle without @, and HTTPS URL of the form https://x.com/{handle}/status/{id}. All three must agree. Deduplicate by ID. |
| author_id, name, avatar | Optional decimal-string X account ID, observed display name and HTTPS profile-image URL. |
| created_at | Required UTC ISO 8601 publication timestamp, independent of delivery time. |
| format | Required enum: short_post, long_post, thread, article, image_post, video, unknown. Preserve attachments independently of format. |
| text_state | Required enum: full, excerpt, unavailable. Describes only the root post. For full supply nonempty text. For excerpt supply nonempty excerpt. For unavailable omit both. Preserve original line breaks. Prefer full long-post text when retrieved. |
| images | Optional ordered array. Photos use {"type":"photo","url":"<HTTPS asset>"}. Video previews use {"type":"video","preview":"<HTTPS thumbnail>"} with optional url only for an observed playable asset. |
| views, likes, replies, reposts, bookmarks | Optional nonnegative integers or null. Omitted and null mean unknown. Zero is an observation. |
| usual, usual_n, usual_note, measured_at | Optional observed baseline views, integer baseline sample size, methodology string and UTC measurement timestamp. Compute views/usual only for known views and a positive baseline. |
| topic | Optional free-text topic supported by the example. |
| pattern, hook, hypothesis | Optional strings for a short heading, observed opening technique and interpretation of why it may work. Distinguish observation from inference. |
| analysis | Optional object. If supplied, require basis (array of evidence types actually inspected) and steps (ordered array of reusable writing instructions in original wording). Optional pacing, presentation and teaching strings. Allowed basis values: post_text, excerpt, thread_posts, article_body, image, transcript, timed_video. Omit unsupported analysis. |
| missing | Required array of applicable gaps: full_post_text, thread_posts, article_body, image_asset, image_analysis, video_asset, transcript, timed_video_analysis. An empty array means no identified gaps for the reported scope. |
| example | Legacy optional boolean fixture marker. Use true on fictional rows as an additional safeguard. Never publish fixtures to the live issue. |

### Evidence rules

- Supply thread_complete=true only for a verified complete ordered self-thread. thread_posts is an ordered array of objects with link and nonempty text. Require at least two distinct posts, the root first, and the same verified author throughout. With an opener alone, mark thread_posts missing.
- article_url may identify a linked article. Require a verified, nonempty article_body and article_complete=true to claim completeness. A linking post or teaser supports only preview analysis.
- transcript is optional and contains genuine spoken text. A video caption or thumbnail does not establish a transcript. Claims about cuts or visual timing require inspected timed footage. An image URL alone does not establish visual analysis.
- Record missing evidence even when the root post text is complete. Never infer metrics, complete bodies or creator words to fill gaps.

## Fictional JSON fixture for offline validation only

All content, dates, identifiers, metrics, asset URLs and retrieval outcomes below are fictional. Only the allowlisted handle names represent real accounts.

```json
{
  "schema_version": 2,
  "fixture": true,
  "request_id": "00000000-0000-4000-8000-000000000042",
  "generated_at": "2026-11-23T09:30:00.000Z",
  "creator_results": [
    {"handle":"thedankoe","status":"ok"},
    {"handle":"Tim_Denning","status":"ok"},
    {"handle":"AlexFinn","status":"error","error_code":"timeline_unavailable"}
  ],
  "rows": [{
    "example": true,
    "id": "9000000000000000042",
    "handle": "thedankoe",
    "link": "https://x.com/thedankoe/status/9000000000000000042",
    "created_at": "2026-11-22T14:05:00.000Z",
    "format": "image_post",
    "text_state": "full",
    "text": "I tried two ways to teach the same exercise.\nThe sketch made the first step easier to see.",
    "images": [{"type":"photo","url":"https://example.invalid/fixture/sketch.png"}],
    "likes": 0, "views": null,
    "topic": "Teaching with diagrams",
    "pattern": "Compare two approaches",
    "hook": "Opens with a small experiment.",
    "analysis": {"basis":["post_text"],"steps":["Name your experiment","Describe the observed difference"],"teaching":"The caption describes a concrete difference."},
    "missing": ["image_analysis"]
  }]
}
```

## ACC validation, compatibility and import

Validate the whole delivery before replacing the local cache or advancing the request status. Check version, UUID, timestamp, fixture markers, creator outcomes, row identities, types, completeness and evidence consistency. Reject unsupported versions and inconsistent deliveries while retaining the last valid data. A matching delivery becomes imported, empty, partial or failed only after recording its outcome in SQLite. A webhook acknowledgment means requested.

Continue reading unversioned legacy {generated_at, rows} feeds. Accept posted as the legacy date alias, normalize text and excerpt according to their actual completeness, and derive a legacy preview from full text when necessary. An uncorrelated legacy delivery cannot complete a v2 request. Other issue titles and handlers retain their contracts.

Merge rows in a transaction by post ID while preserving canonical links referenced by drafts, saved flags, founder edits and historical records. A sparse update must preserve earlier complete evidence and known metrics. Fingerprint source evidence and analysis version independently of engagement metrics. Study filters the display to its three creators. Feed updates must never overwrite Journal entries or Write drafts.

## Historical review before the ACC v2 implementation

The baseline at ec183d76 has the shared sender, legacy outlier importer and GitHub issue reader. The following distinctions matter because this documentation is published separately from the application work:

- The current outliers sender emits only kind. ACC still needs v2 dispatch, UUID tracking and correlated completion. The local review UI keeps Find outlier posts disabled.
- The GitHub reader recognizes the exact issue title and checks freshness against its local file. It reads the first 20 open issues with the feed label. It does not validate this schema, creator outcomes or envelope fixture flag before writing the file.
- The unpublished Study importer checks handle/link agreement, skips example rows, accepts text/excerpt and posted/created_at, and indexes the three creators before the legacy 3× check. It supports supplied ordered threads, article bodies and transcripts. The legacy producer script still filters before publishing. The Study handler must select independently of that script and the separate trending topic rules.
- The local importer infers format and completeness. It does not enforce the explicit text_state, full missing/basis enums, ID agreement or all rich analysis fields. It fingerprints the entire incoming row and replaces stored example JSON on change. ID-based, evidence-preserving merges, metrics-independent analysis reuse and transactional request outcomes remain implementation work.
- The deployed handler's UUID mapping, exact serializer, account restriction and successful update of the target issue remain unverified. Validate offline with fixtures and a captured delivery before enabling the button. No paid search or deployment is authorized by this contract.

Source locations: lib/network5.ts, lib/feed-issues.ts, lib/content.ts, scripts/content/outliers.mjs, scripts/content/README.md and the unpublished lib/study.ts.

## Current ACC receiver on the local review branch

Find outlier posts records a UUID in SQLite and submits the v2 request to the existing webhook. The page reports requested while awaiting a matching result. Check results refreshes the GitHub feed without dispatching another search. A rejected webhook or a delivery in which all three timelines failed shows failed. A mix of successful and failed timelines shows partial. An entirely successful result shows imported or empty.

Validated versioned deliveries are cached directly in SQLite. The legacy JSON file remains the cache for unversioned deliveries. The receiver checks the full envelope before merging source rows and recording the outcome in one transaction. Unknown request IDs cannot complete a request. Replays and older revisions do not replace newer records. The native source payload, post identity, request outcomes and source timestamps are tracked separately from saved outlines. Other webhook kinds retain their original contracts.

The deployed producer and live GitHub issue update still require a separately authorized real delivery.
