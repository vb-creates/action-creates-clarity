"""Focused offline integration suite; never launch the ordinary app."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from tools.rehearsal_runtime import offline_runtime

TARGETS = [
    "test_posts",
    "test_rehearsal_integration",
    "test_build_git_db",
    "test_build_codex_context",
]
INGESTION = [
    "test_segments_v8_checkpoint_migration_preserves_offset_and_legacy_attribution",
    "test_review_v7_migration_quarantines_old_evidence_until_safe_replay",
    "test_metadata_consent_never_grants_ingestion_or_startup_scanning",
    "test_exact_excerpts_attribution_reported_status_and_deduplication",
    "test_partial_tail_and_restart_catch_up_do_not_skip_or_duplicate",
    "test_revocation_after_read_before_atomic_write_persists_nothing",
    "test_ingestion_transaction_rolls_back_evidence_when_cursor_write_fails",
    "test_revocation_hides_retained_evidence_and_isolates_other_project",
    "test_activity_consent_race_cannot_restore_disconnected_source",
    "test_database_refuses_unfenced_generic_ingestion_and_unsafe_batches",
    "test_checkpoint_cas_rejects_second_old_batch",
    "test_ingested_activity_does_not_enter_build_ai_prompt",
    "test_migration_preserves_existing_metadata_only_consent_on_restart",
]
if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tests"))
    with offline_runtime():
        targets = sys.argv[1:] or TARGETS + ["test_codex_activity_ingestion.CodexIngestionTests." + name for name in INGESTION]
        result = unittest.TextTestRunner(verbosity=2).run(unittest.defaultTestLoader.loadTestsFromNames(targets))
    raise SystemExit(not result.wasSuccessful())
