# Integrated ACC private-use readiness — October 27, 2026

Status: BLOCKED for full private daily use. This is a startup/storage assessment and one static registration fix, not a new preview or migration.

## Verified worktree and preserved work

Integrated worktree: C:\Users\Vaibhav\.codex\worktrees\posts-phase4b-rehearsal\action-creates-clarity-v0
Branch: codex/acc-posts-phase4b-integration
HEAD: f066bbc8961a936ebc728a3068374937ad1fe1b8

Existing uncommitted Short Posts, Long Post, Newsletter and LEARN reading work remains intact. No index changes, commits or other worktree edits. The current Product Architecture and Master Launch Checklist were consulted read-only. Offline implementation evidence does not establish genuine-data activation or founder acceptance.

## Actual startup contracts

run.py calls src.server.main. Importing configuration reads the application's .env if present; no such file or credentials were read during this assessment. Without an explicit argument, startup uses ACC_DB_PATH or this worktree's data/clarity.sqlite3. General Database initialization runs schema/feature migrations and interrupted-state recovery updates. Startup unconditionally starts Codex catch-up; opening a BUILD project calls refresh_codex_activity. Setting AI mode offline alone is therefore not an ingestion or storage safety boundary.

tools/serve_shared_writing.py is a different, deliberately restricted host. It verifies an existing evaluation marker, backup, file identity and original-record fingerprints, uses SharedWritingDatabase without the general initializer, blocks credentials/providers/connected ingestion, and permits only POSTS-owned mutations. Its latest initializer can add Short Posts, Long Post and Newsletter tables; restarting it is not guaranteed to be migration-free.

The prior documented shared-host address was http://127.0.0.1:8012/#posts. No listener on port 8012 or serve_shared_writing.py process was observed in this assessment. No preview was launched or restarted. No genuine database was opened, hashed, migrated, copied or read. Its live feature-table inventory and counts were therefore NOT reverified.

## What actually works together

The shared-host code directly reads original saved V2 conversation/message identities for explicitly authorized writing, with separate source permission, selected user spans, guidance and generation consent. It serves the established POSTS editor and scripted Short/Long/Newsletter flows. Existing focused reports document durable storage and provenance. Scripted generation is not real AI writing.

The ordinary application's local Database and routes implement reading history alongside its own BUILD, legacy conversations and POSTS. Existing offline reading evidence covers additive v9 migration, notes, explicit progress corrections, revisions and process restart. These are not evidence that reading is enabled on the genuine shared host.

The restricted host intentionally returns empty LEARN/BUILD/memory bootstrap collections and rejects conversation and BUILD mutations. It is not the complete daily-use ACC runtime. The integrated writing source screen explicitly states that continuing native V2 conversations awaits their native Brain Dump screen; reading saved V2 sources does not install that conversational runtime. Legacy /api/conversations handlers must not be substituted for the native V2 engine. No paused worktree was imported or edited.

## Exact LEARN blocker

There are four layers:
1. index.html requests /learn-reading.js, which was missing from the restricted host's static allowlist. Fixed here.
2. Restricted HTTP routing denies /api/learn/reading and its subroutes.
3. SharedWritingDatabase does not call the reading migration or enable reading_storage_enabled.
4. Its SQLite authorizer permits writes only to 17 POSTS tables, excluding the seven reading tables.

ReadingStore refuses this host before reading I/O. Merely setting a flag or exposing routes would leave missing storage and denied writes. Removing the authorizer would weaken source/BUILD protection and is not an acceptable fix.

The seven reading tables and feature marker are namespaced, additive, and retain global user_version 9. Existing offline tests cover populated-v9 preservation. No destructive incompatibility was found in the current reading schema source; the issue is an unactivated, intentionally restricted storage/runtime contract, not proof of corrupt or incompatible genuine data. Matching global schema version alone does not prove feature availability.

## Bounded fix and verification

Only tools/serve_shared_writing.py functionality changed: /learn-reading.js is now served as a static asset. No API, SQL authorizer, initializer, provider or consent behavior changed.

tests/test_shared_writing.py adds a regression that requests every script referenced by the actual page, checks the reading module is returned, confirms reading GET/POST remain denied, verifies no provider invocation and compares complete fixture fingerprints before/after requests.

Command:
python -B tools/rehearsal_tests.py test_shared_writing.SharedWritingTests.test_loaded_reading_script_is_served_without_enabling_shared_reading_storage test_shared_writing.SharedWritingTests.test_host_blocks_conversation_build_and_unauthorized_origin_with_no_hidden_bootstrap_reads test_shared_writing.SharedWritingTests.test_runtime_sql_denies_source_build_ledger_attach_and_disabled_foreign_keys

Result: 3 Python tests passed, on synthetic temporary storage under existing offline/network/ingestion guards. No accepted durability suites or founder checks repeated.

## Single remaining blocker and proposed resolution

The remaining blocker is the absence of a reviewed, backup-protected full-application startup/storage handoff for the authoritative database. It includes LEARN activation and an explicit native-V2 runtime boundary; this cannot be honestly solved by presenting the writing-only launcher as the whole app.

Before any genuine-data activation, separately approve a bounded plan:
- Pin the exact authoritative file and identified process; establish a current consistent SQLite backup and verify integrity, foreign keys, identity and preservation fingerprints without disclosing transcript text.
- Review installed feature versions and required original source/consent contracts; refuse unknown or busy states.
- Wire only approved additive LEARN schema initialization, feature registration and narrowly scoped reading routes/SQL permissions in one rollback-safe transaction; retain v9 and all original source, BUILD, consent and POSTS protections.
- Define the native Brain Dump continuation/runtime contract explicitly; stop if it requires paused worktree changes. Do not silently enable legacy daily-finalization against V2 records.
- Provide an existing-file-only full-app startup with explicit provider/ingestion-off settings and no implicit credential loading or unrelated recovery writes. Verify the approved same-database activation before offering it for private use.

This plan has NOT been executed. A fresh backup is a migration safeguard, not a replacement database or founder exercise. No safe full-app startup command is supplied because neither the ordinary initializer nor the restricted writing launcher currently satisfies that contract on genuine storage. Do not use bare python run.py or repoint it at the genuine database as a workaround.

Recommended next action: authorize the bounded full-application startup/storage handoff plan above. No writing-quality evaluation, feature expansion or production migration is requested.
