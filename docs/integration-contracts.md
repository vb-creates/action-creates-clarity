# Integration contracts for ACC v1 and v2

This is the preservation list for a later join of ACC v1 and ACC v2. It is read from this repository's code and migrations. The article result shapes live in [article-workflow.md](article-workflow.md). Do not treat this file as a licence to call a routine, reset People, or copy private founder text into git.

## Routine

The webhook URL is `ACC_ROUTINE_WEBHOOK_URL`. The secret is `ACC_ROUTINE_WEBHOOK_KEY`. The header name is `ACC_ROUTINE_WEBHOOK_HEADER`, default `Authorization`, value `Bearer <key>`. The operator names the deployed routine `acc-network-5-comments-feed`. This repository does not hard-code that name. It posts one JSON body per user action. One request is one run and one credit. ACC does not retry a failed or timed-out run, and it does not start a second run while one is open.

Article and study writes use `kind: "write_sample"` and `transport: "notion_write_v1"`. Branch on `purpose` before any study-draft handler. The eight article purposes are `topic_suggestions`, `interview_questions`, `article_synthesis`, `article_draft`, `article_revision`, `supporting_content`, `project_synthesis`, and `post_rewrite`. An unknown purpose fails closed. `post_rewrite` fails closed until the routine branch that understands it is deployed. It must not fall through to a study draft.

The brief and the result are Notion pages. The result is fenced JSON plus a final paragraph `ACC COMPLETE <request_id>`. Missing that marker means still pending. Acknowledgement timeout is 15 seconds (`ARTICLE_ACK_TIMEOUT_MS`). The status poll is 12 seconds (`ARTICLE_POLL_MS`, the same `SAMPLE_POLL_MS` as Study). The article response timeout is 8 minutes from `sent_at` (`ARTICLE_RESPONSE_TIMEOUT_MS`). `usage_limit` is shown only when `error.code` is exactly `usage_limit`. Any other code stays a normal rejection.

Network and People discovery posts use these bodies, from `lib/network5.ts`:

| Kind | When |
| --- | --- |
| `{"kind":"network_batch","replies":true,"my_posts":true}` | First open of the Asia/Kolkata day |
| `{"kind":"network_batch"}` | Find 10 more. People only |
| `{"kind":"comments"}` | Refresh comments only |
| `{"kind":"my_posts"}` | Study sync |
| `{"kind":"outliers"}` | Find outlier posts |
| `{"kind":"trending"}` | Find trending. Not sent on first open |

`discovery_hold` defaults to `1` until someone resumes discovery. While it is `1`, a `network_batch` is not sent. Resetting People sets `discovery_hold` back to `1`. Resume requires the confirmation text `resume discovery`. Archive requires the confirmation text `reset people`. The reset archives the queue tables and feed files, deletes `people_flow`, `x_chats`, and `network_picks`, and does not touch article tables, Content, Journal, or Study. It runs once: a second reset returns the existing archive. After a reset, each discovery row needs its own timestamp. A row at or before `people_reset_at`, or with a missing or unparseable time, is excluded. A fresh pillar batch is one whose `generated_at` is after the reset. Post age is then the 72-hour window measured from that batch.

## Article briefs and results

Field rules, byte limits, citation rules, and the result JSON for every purpose are in [article-workflow.md](article-workflow.md). Preserve these additive brief fields on synthesis and draft:

- `reader_transformation`
- `development_instructions` with `advance_prior`, `contradiction`, `reader_transformation`
- `method_reference` with `writing_methods`, `voice_long_form`, `warnings`
- `narrative_continuity` with `prior_articles` and `explored_arguments`
- `synthesis_context` on draft, including `for_vb_only`
- `content_strategy` (`null` or `{ source, text }`)
- `strategy_context` with `strategy_brain` and `content_map`
- `load_warnings`
- `trims`

`method_reference`, `reader_transformation`, `development_instructions`, `content_strategy`, `load_warnings`, and the draft's central argument and outline are not dropped to fit the 160,000 byte target. Prior articles may shrink to the latest three. Over 180,000 bytes, the send fails closed.

Regenerate synthesis and regenerate draft create a new `article_versions` row. They do not delete turns, older syntheses, drafts, or revisions. A second click while a request is open returns the open request id.

## Tables

Columns below are the identifiers in `CREATE TABLE` plus later `addColumn` / `ensureColumn` calls. History rows are append-only unless the note says a column is updated.

### Article

| Table | Columns | History |
| --- | --- | --- |
| `article_projects` | `id`, `topic`, `topic_why`, `status`, `preparation_date`, `intended_date`, `intended_edited`, `custom_instructions`, `notes`, `synthesis_json`, `emerging_json`, `knowledge_refs`, `decisions_json`, `batch_checkpoint`, `current_version_id`, `approved_version_id`, `writer_note`, `created_at`, `updated_at`, `education_id`, `knowledge_json`, `audience_feedback`, `source_post_id`, `resource_insights` | Current pointer. `synthesis_json` moves forward. Older syntheses stay in `article_versions` |
| `article_turns` | `id`, `project_id`, `position`, `source_type`, `text`, `skipped`, `created_at`, `updated_at` | Answers are updated in place. Rows are not deleted |
| `article_requests` | `id`, `request_id`, `project_id`, `education_id`, `post_id`, `purpose`, `status`, `count_requested`, `brief_sha256`, `brief_json`, `result_json`, `error_code`, `error_detail`, `notion_brief_page`, `notion_result_page`, `wire_json`, `created_at`, `updated_at`, `sent_at`, `completed_at` | One row per request. Status changes. Rows are not deleted |
| `article_versions` | `id`, `project_id`, `source_type`, `parent_id`, `request_id`, `title`, `body`, `meta_json`, `created_at` | Append-only, except a founder edit of the working draft updates that draft's `body`. `meta_json.gap_warnings` records `[gap:` without removing the text |
| `article_support` | `id`, `project_id`, `version_id`, `request_id`, `script`, `cues_json`, `x_caption`, `posts_json`, `edited_json`, `created_at`, `updated_at` | One row per project, replaced when supporting content is regenerated |
| `education_projects` | `id`, `title`, `reader`, `reader_problem`, `transformation`, `asset`, `areas`, `gaps`, `status`, `active`, `synthesis_json`, `writer_note`, `created_at`, `updated_at` | Current project |
| `education_history` | `id`, `project_id`, `before_json`, `after_json`, `created_at` | Append-only, last 30 kept |

### People, network, resonant posts

| Table | Columns | History |
| --- | --- | --- |
| `people` | `id`, `name`, `handle`, `profile_url`, `notes`, `tags`, `status`, `next_follow_up`, `dm_draft`, `created_at`, `updated_at`, `warm`, `warm_reason`, `about`, `latest_post_id`, `x_user_id` | Not cleared by the People archive |
| `people_flow` | `person_id`, `queue`, `post_id`, `post_text`, `post_url`, `post_created_at`, `metrics_json`, `avatar_url`, `tries`, `exchanges`, `entered_on`, `last_reply_text`, `last_reply_at`, `try_marked_on`, `source`, `followers`, `reply_url`, `dm_started_at`, `pillar`, `topic_id`, `why_match`, `bio` | Deleted on People reset after the archive copy |
| `people_history` | `id`, `person_id`, `action`, `text`, `at` | Append-only |
| `network_actions` | `id`, `username`, `user_id`, `day`, `action`, `source_post_id`, `created_at` | Append-only |
| `network_picks` | `day`, `position`, `user_id`, `username`, `payload` | Deleted on People reset after the archive copy |
| `network_requests` | `kind`, `day`, `sent_at` | One row per kind and day |
| `x_chats` | `conversation_id`, `queue`, `payload` | Deleted on People reset after the archive copy |
| `cadence` | `person_id`, `status`, `stage`, `public_touches`, `next_public_on`, `engaged`, `day1_due`, `day1_sent_on`, `day4_due`, `day4_sent_on`, `replied`, `newsletter_topic`, `context_what`, `context_interests`, `context_goals`, `context_notes`, `screenshot_path`, `source_url`, `follow_up_on`, `agree_reply`, `nuance_reply`, `perspective_reply`, `resource_reply`, `last_reply_at`, `original_stage`, `source_links`, `first_contact`, `feed_hash`, `feed_queue`, `queue_reason`, `feed_sort`, `feed_source`, `feed_post_url`, `feed_dm`, `dm_sent_on`, `followup_sent_on`, `dm_replied_on`, `sell_sent_on` | Archived, not deleted, by the People reset |
| `cadence_drafts` | `id`, `person_id`, `kind`, `body`, `reply_to_url`, `reply_to_tweet_id`, `drafted_at`, `drafted_by`, `used_on`, `intent_url`, `situation`, `style`, `slot`, `origin`, `post_url`, `active`, `meta` | Archived with the cadence lists |
| `cadence_exchanges` | `id`, `person_id`, `exchange_date`, `side`, `kind`, `link`, `note` | Archived |
| `keep_engaging` | `person_id`, `why`, `interests`, `last_engaged_on`, `remind_days`, `added_on` | Archived |
| `public_return` | `person_id`, `tweet_id`, `post_url`, `post_text`, `surfaced_at`, `waiting_next`, `draft_id` | Archived |
| `dm_memory` | `person_id`, `said`, `goals`, `problems`, `promises`, `excitement`, `value_given`, `asks`, `responses`, `newsletter_attribution`, `updated_at` | Archived |
| `taste_signals` | `id`, `signal`, `handle`, `author_id`, `post_id`, `post_text`, `followers`, `reason`, `suggestion`, `final_text`, `at`, `blocked`, `released` | Kept. `released` is a later column |
| `content_posts` | `id`, `text`, `created_at`, `views`, `replies`, `reposts`, `likes`, `usual`, `signups`, `pattern`, `example`, `removed`, `text_state`, `bookmarks`, `images`, `avatar_url`, `measured_at` | Metrics update. Removed is a flag |
| `content_outliers` | `link`, `handle`, `name`, `topic`, `posted`, `views`, `usual`, `usual_n`, `usual_range`, `usual_note`, `ratio`, `format`, `hook`, `pattern`, `hypothesis`, `excerpt`, `measured_as_of`, `flag`, `replies`, `reposts`, `likes`, `bookmarks`, `images`, `avatar_url`, `quote_handle`, `pattern_kept` | Study examples |
| `personal_post_work` | `post_id`, `worthwhile`, `worthwhile_at`, `revisit_on`, `article_id`, `education_id`, `note`, `updated_at` | One row per post |
| `personal_rewrites` | `id`, `post_id`, `request_id`, `angle`, `text`, `created_at` | Append-only per request |

### Writing learning

| Table | Columns | History |
| --- | --- | --- |
| `writing_events` | `id`, `scope`, `request_id`, `revision`, `action`, `edit_id`, `send_id`, `authored`, `reason`, `created_at` | Append-only |
| `voice_edits` | `id`, `kind`, `source_id`, `draft`, `final_text`, `created_at` | Append-only |
| `content_samples` | `cache_key`, `pattern`, `sample`, `sources`, `request_id`, `example`, `created_at` | Current sample for a cache key |
| `content_sample_history` | `id`, `cache_key`, `sample`, `pattern`, `sources`, `request_id`, `example`, `created_at` | Append-only |
| `content_sample_requests` | `id`, `request_id`, `cache_key`, `pattern`, `created_at` | One row per request |
| `study_writes` | `draft_id`, `request_id`, `format`, `sources`, `note` | Current study write |
| `study_write_v3` | `request_id`, `sent`, `response` | Request and response |
| `study_write_preferences` | `draft_id`, `settings` | Current preferences |
| `released_write_requests` | `request_id`, `cache_key`, `pattern`, `created_at`, `format`, `sources`, `resolved` | Released requests stay |

`settings` is `key`, `value`. Keys read or written in this repository include `article_methods_page_id`, `article_voice_page_id`, `content_strategy_page_id`, `content_strategy_path`, `discovery_hold`, `people_reset_at`, `people_reset_archive`, `people_reset_skip_log`, `people_cadence_archived`, `people_pool_stamp`, `network_batch_at`, `network_batch_day`, `network_batch_inflight`, `notion_allowlist`, `notion_last_success`, `notion_notes_day`, `notion_notes_status`, `write_sample_note`, `x_access_token`, `x_refresh_token`, `x_user_id`, `x_username`, `x_spend_cap_cents`, and the feed, sync, and taste keys in `lib/`.

## data/

`data/*` is gitignored, with the exceptions in `.gitignore` for `data/import/reply_guy_people.json` and `data/import/feed/.gitkeep`.

| Path | Role |
| --- | --- |
| `data/acc.sqlite` | Default database (`ACC_DB_PATH` overrides it) |
| `data/strategy/master-content-strategy.md` | Local Master Content Strategy. Never commit it |
| `data/import/feed/` | Routine results copied locally: `network5_pool.json`, `vb_replies_sync.json`, `suggested_replies.json`, `x_chat_dms.json`, `reply_guy_contacts.json`, `write_sample.json` |
| `data/suggested_replies.json` | Suggested replies outside the feed directory |
| `data/taste.json` | Recomputed taste file |
| `data/sync-repo/feed/` | Copy of the acc-sync feed |
| `data/archive/people-reset-<stamp>/` | `tables.json` plus the feed files copied before a People reset |

## Environment

| Name | Role |
| --- | --- |
| `ARTICLE_WORKFLOW` | `1` allows an article or rewrite webhook. Unset stores the project and sends nothing |
| `ACC_ROUTINE_WEBHOOK_URL`, `ACC_ROUTINE_WEBHOOK_KEY`, `ACC_ROUTINE_WEBHOOK_HEADER` | The one routine webhook |
| `ACC_NOTION_TOKEN` | Notion read and private brief pages |
| `ACC_DB_PATH` | Database file |
| `ACC_SYNC` | `off` skips the feed watcher |
| `ACC_AI_API_KEY`, `ACC_AI_BASE_URL`, `ACC_AI_MODEL`, `OPENAI_API_KEY` | Check-in and chat adapter, separate from the routine |
| `ACC_X_BEARER_TOKEN`, `ACC_X_CLIENT_ID`, `ACC_X_CLIENT_SECRET`, `ACC_X_REDIRECT_URI` | X read |
| `STUDY_WRITE_V`, `STUDY_WRITE_CONTROLS`, `STUDY_WRITE_EDITORIAL`, `STUDY_WRITE_LEARNING`, `STUDY_WRITE_NOTION` | Study write contract flags |
| `BEEHIIV_API_KEY`, `BEEHIIV_PUBLICATION_ID` | Newsletter stats |
| `GITHUB_TOKEN` | Issue feed reads |

There is no dependency lock beyond `package.json` / `package-lock.json`. Article code uses the Node standard library and the existing Next app.

## Invariants

ACC does not post, reply, or send a DM. The person clicks Post. Private founder material stays out of git, fixtures, logs, and pull requests. Fixtures are synthetic. Interview answers, drafts, syntheses, and revisions are kept. A regenerate adds a version. A People reset does not delete them.
