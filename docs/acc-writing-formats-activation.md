# Long Post + Newsletter activation — October 28, 2026

The explicitly approved native-later storage activation and guarded offline restart are complete. This is local storage/product integration plus mocked verification, not real-AI writing-quality acceptance or a launch.

## Exact change

Target: C:/Users/Vaibhav/Documents/ACC-Private/stores/native-later/acc.sqlite3.

Seven existing reviewed tables were added: long_post_batches, long_post_drafts, long_post_selections, newsletter_batches, newsletter_batch_sources, newsletter_selections, newsletter_drafts. The frozen existing contracts contain 46 named CREATE objects: seven tables, one explicit cycle-uniqueness index and 38 lineage/provenance/namespace triggers, plus their declared constraints. Reviewed namespace triggers include relevant existing writing tables. No existing table definition or prior schema object was altered.

Table count changed from 41 to 48; global schema remains 9. The only two inserted data rows are long_posts=1 and newsletter=1 in posts_storage_features. The original conversation_writing=1 marker remains. No conversations, messages, drafts, source permissions or preferences were inserted or rewritten. The existing two conversations/four messages, IDs, timestamps, consent and revision metadata were preserved. A strict SQLite authorizer denied all existing-record DML other than the two exact marker inserts. Existing table metadata and all original schema definitions matched before commit and after the live checks. Integrity is ok; foreign-key violations are zero.

The application source and both contract hashes matched the independently recorded prior implementation. No application functionality was changed in this activation task. Private one-shot backup/installer/verification helpers and this documentation were added. No general initializer, broad private_storage.activate, unrelated recovery, BUILD/LEARN migration or owner merge was run.

## Fresh backup and private evidence

Backup:
C:/Users/Vaibhav/Documents/ACC-Private/backups/native-later-formats-20261028T024106Z-7d785ed6/before-formats.sqlite3

SHA-256: 1b4b7022ae62a5e316039c8fb65201d6e991109c8e123c22f189df4a3372a024

Backup-manifest digest: 271c7f5cf355e2f1a6eb8adb56f8f87cd4c6014c0e881cc572830ce686aa5e6a

A SQLite backup-API snapshot was taken through read-only immutable access only after verifying empty WAL/journal and pinning source/sidecars against writers. Backup/source schema and non-sensitive record metadata matched, as did non-header database bytes. Full integrity/FK checks passed. Sources were unchanged during backup; the backup hash was rechecked before activation and after restart. The durable directory is outside .test-tmp and has protected access for the current Windows user and SYSTEM only. The file inherits those private permissions. Older backups and originals were preserved.

Private control/evidence directory:
C:/Users/Vaibhav/Documents/ACC-Private/access/writing-formats-20261028T024106Z-7d785ed6

Plan digest: b9ab8dba5efc9c718ec23e57b8f88370c1c539a0995e39ad93c60a707c0fd8cc

Activation-result digest: 5b4bd129deda5c944b9d68db55e3310d03412572fab0e5dc71c18e2bb1083a64

Files there include backup-ready.json, format-plan.json, activation-result.json, four owner-approved receipts, ownership-approved.json, runtime-process.json and post-startup-verification.json. No private message bodies are included in the human-facing evidence.

## Owner and process boundaries

The four-owner identities, paths, roles, labels and primary history owner are unchanged. Native-later retains native_write + writing_write; native-early retains the same scopes but was not migrated. Founder-writing retains writing_write; history remains read-only with no write scopes. No content-reading permission, per-source writing consent or external transmission permission was added. All four source ACLs are unchanged. The other three owners' main database bytes, identities and modification times remain identical to their pre-activation baseline, with no pending WAL writes; history has no sidecars. Separate paused worktrees were not edited.

New ownership-approved.json canonical SHA-256:
9bf6b0745bdbff3e5079e9808be15c43cdda341728b3dea3fdaca2ff8b7f0f78

All four code-bound receipts were repinned to the reviewed current source. Only native-later's schema hash and backup reference changed. New source scopes were not required.

After backup/plan/identity checks, only old PID 21132 was stopped, with its creation identity checked to prevent PID reuse. One guarded restart used tools/private_acc.py serve-owners with the new manifest and exact digest. It used a sanitized environment, offline-only configuration and no AI policy flags or mock injection. Current PID: 11652. Address: http://127.0.0.1:8012/#posts. Listener is 127.0.0.1 only. No credentials, provider calls or ingestion were activated.

## Actual product state

For native-later, Short Posts, Long Post and Newsletter now advertise complete installed writing storage inside the existing three-section Your Writing Voice workspace. Original saved native source identities are present. Pre-consent source review, explicit writing permission, permitted guidance, local request preparation, source-linked topic/batch history routes and the common edit/save/reopen/duplicate/revision/provenance infrastructure are connected.

Actual generation remains disabled for all three formats. No real topics/posts or scripted substitutes were generated in genuine storage. Real AI needs separate provider/owner allowance approval and real-AI quality remains deferred, not accepted. Mock transports exist only in isolated automated fixtures.

Newsletter currently reports 0/3 eligible sources, cycle not due, ready=false. Two saved conversations exist in this owner, but neither has POSTS content permission. Activation did not grant it. Even after source consent, three distinct eligible conversations and the due editorial cycle remain required. No sources are pooled from native-early. Native-early intentionally remains Short Posts-only for storage; founder-writing's old draft URLs and records are preserved in their own owner.

## Focused checks run now

- Three new disposable installer checks passed: exact seven-table/two-marker addition with old record/schema preservation; forbidden-source-write rollback of every new object; existing/partial contract refusal without repair.
- Ten existing focused actual-owner HTTP tests passed: Long Post topics/choice/draft/editor/provenance/reopen; Newsletter topics/choice/draft/persistence; three-source and cycle conditions; duplicate-source refusal; default-off provider guard; missing/wrong scope; prepared request revocation/corrections; in-flight Long and Newsletter revocation; all three formats in the shared history/editor. Mock providers only.
- Eleven selected JavaScript/controller/actual-router checks passed: explicit topic choice, Newsletter count/cycle states, source attribution, three-topic issue flow, 40,000-character save/copy and all four delayed duplicate-navigation/failure safeguards. No broad suite or founder exercise was repeated.
- Thirty-seven live localhost checks passed: all owner capabilities and new manifest, offline config, original source-ID set and locked metadata-only source pages, empty topic/draft histories, generation unavailability, honest Newsletter eligibility, rejected generation/BUILD/LEARN/ingestion/AI mutations, missing review hash, invalid/stale owner headers, external Origin and actual product assets. No genuine message/draft bodies were fetched and no app records were written by these live checks. Post-check metadata exactly matches the committed activation.

No unresolved failures. Before source mutation, synthetic verification exposed a sqlite.Row/tuple comparison in the one-shot installer; it was corrected and all installer checks passed. A preparation attempt was safely refused by the existing strict backup allowlist because it selected the older target backup instead of the new approved one; the helper was corrected to use the fresh backup without expanding the guard. That refusal occurred before stopping the host or writing the source. No protective restriction was removed.

Test logs: .test-tmp/writing-formats-integration/activation-installer-final.txt, activation-routes.txt and activation-ui.txt. Previous accepted broad tests were not repeated.

## Remaining limitations and next capability

No known storage integration blocker remains for native-later. Real provider activation, genuine voice/grounding/distinctness quality and full connected-product founder acceptance are not established by offline tests. BUILD mutations, unrelated LEARN activation, public publishing and connected ingestion remain disabled. No commits, merges or deployments occurred.

The next meaningful product capability from the [Master Launch Checklist](https://app.notion.com/p/3f98dd86df1b81d19423f52afa0edda6) and [Product Architecture](https://app.notion.com/p/3f78dd86df1b8034a1c7c14fefbfa300) is the two-part contextual LEARN flow: identify knowledge gaps and recommend attributable learning sources, then explore grounded real-world applications/opportunities connected to permitted interests and BUILD direction. Durable reading is only its existing foundation. This recommendation does not activate LEARN storage or authorize external research/provider calls; no new capability was started in this bounded activation task. No Notion item was marked founder-accepted or launched.
