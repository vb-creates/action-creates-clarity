"""Offline coverage for the read-only Connected Context local Git adapter."""

import shutil
import json
import os
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

from src.db import Database, new_id, now
from src.local_git_adapter import (
    LocalGitSnapshotError,
    authorize_local_git_repository,
    capture_local_git_snapshot,
    _git_bytes,
    _metadata_change,
)


class LocalGitSnapshotAdapterTests(unittest.TestCase):
    def setUp(self):
        temp_root = Path(__file__).resolve().parents[1] / ".test-tmp"
        temp_root.mkdir(exist_ok=True)
        self.root = Path(tempfile.mkdtemp(prefix="local-git-adapter-", dir=temp_root))
        self.db = Database(self.root / "acc.sqlite3")
        self.project = self._project("ACC development")
        self.repository = self._repository("acc-repository")

    def tearDown(self):
        shutil.rmtree(self.root, ignore_errors=True)

    def _project(self, name):
        project_id = new_id()
        stamp = now()
        with self.db.connect() as con:
            con.execute(
                "INSERT INTO build_projects(id,name,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (project_id, name, "Synthetic project for Git adapter tests.", "active", stamp, stamp),
            )
        return {"id": project_id, "name": name}

    def _repository(self, name):
        path = self.root / name
        self._git(path.parent, "init", "-b", "main", str(path))
        (path / "README.md").write_text("Synthetic repository.\n", encoding="utf-8")
        self._git(path, "add", "README.md")
        self._git(path, "-c", "user.name=ACC Test", "-c", "user.email=acc-test@example.invalid", "commit", "-m", "Synthetic baseline")
        return path

    @staticmethod
    def _git(path, *arguments):
        return subprocess.run(["git", "-C", str(path), *arguments], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def _authorize(self, project=None, repository=None, source_key="git:acc-test"):
        return authorize_local_git_repository(
            self.db,
            source_key,
            "Synthetic ACC repository",
            (project or self.project)["id"],
            str(repository or self.repository),
        )

    def _execution_probe(self, name):
        marker = self.root / f"{name}-executed.txt"
        helper = self.root / f"{name}-probe.py"
        helper.write_text(
            "from pathlib import Path\nimport sys\n"
            "Path(sys.argv[1]).write_text('Synthetic configured command executed.')\n"
            "sys.stdout.buffer.write(b'probe-token\\0')\n",
            encoding="utf-8",
        )
        command = f'"{Path(sys.executable).as_posix()}" "{helper.as_posix()}" "{marker.as_posix()}"'
        # The helper itself must work, independent of Git's shell availability.
        subprocess.run([sys.executable, str(helper), str(marker)], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        self.assertTrue(marker.exists())
        marker.unlink()
        return marker, command

    @staticmethod
    def _child_starts(trace):
        return [event for line in trace.read_text(encoding="utf-8").splitlines()
                if (event := json.loads(line)).get("event") == "child_start"] if trace.exists() else []

    def _capture_with_execution_trace(self, trace, callback):
        run = subprocess.run
        def traced_run(*args, **options):
            options = dict(options)
            options["env"] = {**options["env"], "GIT_TRACE2_EVENT": str(trace)}
            return run(*args, **options)
        with patch("src.local_git_adapter.subprocess.run", side_effect=traced_run) as execution:
            result = callback()
        return result, execution

    def test_configured_fsmonitor_is_never_executed_by_authorization_or_capture(self):
        marker, command = self._execution_probe("fsmonitor")
        self._git(self.repository, "config", "core.fsmonitor", command)
        baseline_trace = self.root / "fsmonitor-baseline.jsonl"
        with patch.dict(os.environ, {"GIT_TRACE2_EVENT": str(baseline_trace)}):
            self._git(self.repository, "status", "--porcelain=v1", "--untracked-files=no")
        self.assertTrue(any("fsmonitor-probe.py" in str(event.get("argv")) for event in self._child_starts(baseline_trace)))
        marker.unlink(missing_ok=True)
        hardened_trace = self.root / "fsmonitor-hardened.jsonl"
        def capture():
            linked = self._authorize()
            return capture_local_git_snapshot(self.db, linked["source"]["id"])
        _, execution = self._capture_with_execution_trace(hardened_trace, capture)
        self.assertFalse(marker.exists(), "ACC executed the repository-configured fsmonitor command.")
        self.assertEqual(self._child_starts(hardened_trace), [], "ACC dispatched an executable Git helper.")
        self.assertGreater(len(execution.call_args_list), 0)
        for call in execution.call_args_list:
            self.assertIn("core.fsmonitor=false", call.args[0])
            self.assertIs(call.kwargs["shell"], False)
            self.assertGreater(call.kwargs["timeout"], 0)
        self.assertEqual(self._git(self.repository, "config", "--get", "core.fsmonitor").stdout.decode().strip(), command)

    def test_configured_clean_filter_cannot_execute_during_metadata_capture(self):
        marker, command = self._execution_probe("clean-filter")
        (self.repository / ".gitattributes").write_text("README.md filter=synthetic\n", encoding="utf-8")
        self._git(self.repository, "config", "filter.synthetic.clean", command)
        fixture = self.repository / "README.md"
        fixture.write_text("synthetic repository.\n", encoding="utf-8")
        previous = fixture.stat()
        os.utime(fixture, ns=(previous.st_atime_ns, previous.st_mtime_ns + 2_000_000_000))
        baseline_trace = self.root / "filter-baseline.jsonl"
        with patch.dict(os.environ, {"GIT_TRACE2_EVENT": str(baseline_trace)}):
            self._git(self.repository, "status", "--porcelain=v1", "--untracked-files=no")
        self.assertTrue(any("clean-filter-probe.py" in str(event.get("argv")) for event in self._child_starts(baseline_trace)))
        marker.unlink(missing_ok=True)
        hardened_trace = self.root / "filter-hardened.jsonl"
        def capture():
            linked = self._authorize()
            return capture_local_git_snapshot(self.db, linked["source"]["id"])
        captured, _ = self._capture_with_execution_trace(hardened_trace, capture)
        self.assertFalse(marker.exists(), "ACC executed a repository clean filter.")
        self.assertEqual(self._child_starts(hardened_trace), [])
        self.assertEqual(captured["snapshot"]["evidence"]["working_tree"]["changes"], [{"status": " M", "paths": ["README.md"]}])

    def test_inherited_git_execution_and_repository_redirection_are_removed(self):
        marker, command = self._execution_probe("environment")
        other_repository = self._repository("other-repository")
        linked = self._authorize()
        poisoned = {
            "GIT_DIR": str(other_repository / ".git"), "GIT_WORK_TREE": str(other_repository),
            "GIT_INDEX_FILE": str(self.root / "unrelated-index"),
            "GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "core.fsmonitor", "GIT_CONFIG_VALUE_0": command,
            "GIT_EXTERNAL_DIFF": command, "GIT_PAGER": command, "GIT_ASKPASS": command,
            "GIT_TRACE": str(self.root / "unexpected-trace"),
            "OPENAI_API_KEY": "synthetic-not-a-real-secret", "SOCIALDATA_API_KEY": "synthetic-not-a-real-secret",
            "LD_PRELOAD": "synthetic-library", "DYLD_INSERT_LIBRARIES": "synthetic-library",
        }
        with patch.dict(os.environ, poisoned), patch("src.local_git_adapter.subprocess.run", wraps=subprocess.run) as execution:
            captured = capture_local_git_snapshot(self.db, linked["source"]["id"])
        self.assertEqual(captured["snapshot"]["evidence"]["repository"]["head_commit"], self._git(self.repository, "rev-parse", "HEAD").stdout.decode().strip())
        self.assertFalse(marker.exists())
        self.assertFalse((self.root / "unexpected-trace").exists())
        for call in execution.call_args_list:
            args, options = call.args[0], call.kwargs
            self.assertTrue(Path(args[0]).is_absolute())
            self.assertNotEqual(Path(options["cwd"]), self.repository)
            self.assertIn("--no-pager", args)
            self.assertIn("--no-replace-objects", args)
            self.assertIn("protocol.allow=never", args)
            self.assertIn("submodule.recurse=false", args)
            self.assertIn(f"core.hooksPath={os.devnull}", args)
            self.assertIn("log.showSignature=false", args)
            self.assertIn("log.mailmap=false", args)
            environment = options["env"]
            self.assertEqual(environment["GIT_NO_LAZY_FETCH"], "1")
            self.assertEqual(environment["GIT_CONFIG_GLOBAL"], os.devnull)
            for key in poisoned.keys() - {"GIT_PAGER"}:
                self.assertNotIn(key, environment)

    def test_unapproved_git_operations_are_rejected_without_execution(self):
        with patch("src.local_git_adapter.subprocess.run") as execution:
            with self.assertRaises(LocalGitSnapshotError):
                _git_bytes(self.repository, "config", "--get", "core.fsmonitor")
        execution.assert_not_called()

    def test_malformed_index_paths_are_rejected_before_filesystem_inspection(self):
        for path in ("", ".", "../outside.py", "folder/../../outside.py", "C:outside.py", "C:/outside.py", "\\outside.py"):
            with self.subTest(path=path), patch.object(Path, "lstat") as inspection:
                with self.assertRaises(LocalGitSnapshotError):
                    _metadata_change(self.repository, path, b"100644", None)
                inspection.assert_not_called()

    def test_config_includes_are_rejected_before_git_or_included_target_reads(self):
        configuration = self.repository / ".git" / "config"
        original = configuration.read_bytes()
        target = self.root / "credentials.json"
        target.write_text("Synthetic private-file target; must never be opened.\n", encoding="utf-8")
        for section in ("[include]", '[InClUdEiF "gitdir:anywhere"]', "[in\\\nclude]"):
            with self.subTest(section=section):
                configuration.write_bytes(original + f'\n{section}\n path = "{target.as_posix()}"\n'.encode())
                opened = []
                original_open = Path.open
                def guarded_open(path, *args, **options):
                    opened.append(path)
                    self.assertNotEqual(path, target, "Git's included private target was opened.")
                    return original_open(path, *args, **options)
                with patch.object(Path, "open", guarded_open), patch("src.local_git_adapter.subprocess.run") as execution:
                    with self.assertRaises(LocalGitSnapshotError):
                        self._authorize()
                execution.assert_not_called()
                self.assertNotIn(target, opened)
        self.assertEqual(self.db.list_connected_sources(), [])

    def test_external_git_metadata_redirections_are_rejected_before_execution(self):
        for name in ("commondir", "objects/info/alternates", "objects/info/http-alternates"):
            with self.subTest(name=name):
                redirected = self.repository / ".git" / name
                redirected.parent.mkdir(parents=True, exist_ok=True)
                redirected.write_text("Synthetic external metadata path.\n", encoding="utf-8")
                with patch("src.local_git_adapter.subprocess.run") as execution:
                    with self.assertRaises(LocalGitSnapshotError):
                        self._authorize()
                execution.assert_not_called()
                redirected.unlink()
        linked_worktree = self.root / "linked-worktree"
        linked_worktree.mkdir()
        (linked_worktree / ".git").write_text(f"gitdir: {self.repository / '.git'}\n", encoding="utf-8")
        with patch("src.local_git_adapter.subprocess.run") as execution:
            with self.assertRaises(LocalGitSnapshotError):
                self._authorize(repository=linked_worktree)
        execution.assert_not_called()

    def test_sensitive_metadata_is_omitted_and_protected_files_are_not_inspected(self):
        sensitive_paths = [
            ".env", ".env.example", "credentials.json", "auth.json", "secrets/test.txt",
            "credentials/test.txt", "private/test.txt", "data/private.sqlite3", "local.db-wal",
            "certificate.pem", "private.key", "identity.p12", "identity.pfx", "id_rsa",
            "id_ed25519", "id_ecdsa", ".ssh/config", ".codex/sessions/synthetic.jsonl",
            ".codex/transcripts/synthetic.jsonl", ".codex/history.jsonl",
        ]
        safe_paths = ["src/auth.py", "src/credentials.py", "src/settings.py", "config.example.json"]
        for name in sensitive_paths + safe_paths:
            path = self.repository / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("Synthetic test content.\n", encoding="utf-8")
        self._git(self.repository, "add", "--", *sensitive_paths, *safe_paths)
        self._git(self.repository, "-c", "user.name=ACC Test", "-c", "user.email=acc-test@example.invalid", "commit", "-m", "Synthetic source-path baseline")
        for name in sensitive_paths + safe_paths:
            (self.repository / name).write_text("Synthetic changed test content.\n", encoding="utf-8")
        linked = self._authorize()
        inspected = []
        original_lstat = Path.lstat
        original_open = Path.open
        opened = []
        def tracked_lstat(path, *args, **kwargs):
            inspected.append(path)
            return original_lstat(path, *args, **kwargs)
        def metadata_only_open(path, *args, **kwargs):
            self.assertIn(path, {self.repository / ".git/config", self.repository / ".git/config.worktree"})
            opened.append(path)
            return original_open(path, *args, **kwargs)
        with patch.object(Path, "lstat", tracked_lstat), patch.object(Path, "open", metadata_only_open), patch.object(Path, "read_text", side_effect=AssertionError("Source content read")), patch.object(Path, "read_bytes", side_effect=AssertionError("Source content read")):
            captured = capture_local_git_snapshot(self.db, linked["source"]["id"])
        self.assertGreater(len(opened), 0)
        working_tree = captured["snapshot"]["evidence"]["working_tree"]
        self.assertEqual({entry["paths"][0] for entry in working_tree["changes"]}, set(safe_paths))
        self.assertEqual(working_tree["excluded_tracked_path_count"], len(sensitive_paths))
        persisted = json.dumps(captured["snapshot"]) + json.dumps(self.db.connected_context_for_project(self.project["id"]))
        for name in sensitive_paths:
            self.assertNotIn(name, persisted)
            self.assertNotIn(self.repository / name, inspected)

    def test_sensitive_branch_and_commit_subject_are_safely_omitted(self):
        self._git(self.repository, "branch", "-m", "feature/auth.json")
        self._git(self.repository, "-c", "user.name=ACC Test", "-c", "user.email=acc-test@example.invalid", "commit", "--allow-empty", "-m", "Update credentials.json")
        linked = self._authorize()
        captured = capture_local_git_snapshot(self.db, linked["source"]["id"])
        evidence = captured["snapshot"]["evidence"]
        self.assertFalse(evidence["repository"]["detached_head"])
        self.assertIn("omitted", evidence["repository"]["branch"])
        self.assertIn("omitted", evidence["repository"]["latest_commit"]["message"])
        persisted = json.dumps(captured["snapshot"]) + json.dumps(self.db.connected_context_for_project(self.project["id"]))
        self.assertNotIn("auth.json", persisted)
        self.assertNotIn("credentials.json", persisted)

    def test_captures_authorized_repository_metadata_and_evidence_backed_context(self):
        linked = self._authorize()
        captured = capture_local_git_snapshot(self.db, linked["source"]["id"])

        evidence = captured["snapshot"]["evidence"]
        self.assertEqual(evidence["repository"]["branch"], "main")
        self.assertFalse(evidence["repository"]["detached_head"])
        self.assertRegex(evidence["repository"]["head_commit"], r"^[0-9a-f]{40}$")
        self.assertEqual(evidence["repository"]["latest_commit"]["message"], "Synthetic baseline")
        self.assertTrue(evidence["working_tree"]["clean"])
        self.assertTrue(captured["snapshot"]["captured_at"])
        items = self.db.connected_context_for_project(self.project["id"])
        self.assertEqual({item["item_type"] for item in items}, {"implementation_report", "observation"})
        self.assertEqual({item["status"] for item in items}, {"unknown"})
        self.assertTrue(all(item["supporting_evidence"] for item in items))
        self.assertIn("does not verify", next(item["statement"] for item in items if item["item_type"] == "implementation_report"))

    def test_missing_or_non_git_repository_is_rejected_before_registration(self):
        with self.assertRaises(LocalGitSnapshotError):
            self._authorize(repository=self.root / "missing")
        self.assertEqual(self.db.list_connected_sources(), [])

    def test_detached_head_is_captured_without_inventing_a_branch(self):
        self._git(self.repository, "checkout", "--detach")
        linked = self._authorize()
        captured = capture_local_git_snapshot(self.db, linked["source"]["id"])

        repository = captured["snapshot"]["evidence"]["repository"]
        self.assertTrue(repository["detached_head"])
        self.assertIsNone(repository["branch"])

    def test_uncommitted_tracked_changes_are_observations_not_completion_proof(self):
        (self.repository / "README.md").write_text("Synthetic changed repository.\n", encoding="utf-8")
        linked = self._authorize()
        captured = capture_local_git_snapshot(self.db, linked["source"]["id"])

        working_tree = captured["snapshot"]["evidence"]["working_tree"]
        self.assertFalse(working_tree["clean"])
        self.assertEqual(working_tree["changes"], [{"status": " M", "paths": ["README.md"]}])
        observation = next(item for item in captured["context_items"] if item["item_type"] == "observation")
        self.assertIn("unverified work, not proof of completion", observation["statement"])

    def test_staged_and_unstaged_metadata_preserves_added_deleted_and_modified_statuses(self):
        obsolete = self.repository / "obsolete.txt"
        obsolete.write_text("Synthetic obsolete fixture.\n", encoding="utf-8")
        self._git(self.repository, "add", "obsolete.txt")
        self._git(self.repository, "-c", "user.name=ACC Test", "-c", "user.email=acc-test@example.invalid", "commit", "-m", "Synthetic status baseline")
        readme = self.repository / "README.md"
        readme.write_text("Synthetic staged update.\n", encoding="utf-8")
        new_file = self.repository / "new_module.py"
        new_file.write_text("# Synthetic new module.\n", encoding="utf-8")
        self._git(self.repository, "add", "README.md", "new_module.py")
        readme.write_text("Synthetic update after staging with different metadata.\n", encoding="utf-8")
        obsolete.unlink()
        self._git(self.repository, "add", "--update", "--", "obsolete.txt")
        linked = self._authorize()
        captured = capture_local_git_snapshot(self.db, linked["source"]["id"])
        working_tree = captured["snapshot"]["evidence"]["working_tree"]
        self.assertFalse(working_tree["clean"])
        self.assertEqual({entry["paths"][0]: entry["status"] for entry in working_tree["changes"]}, {
            "README.md": "MM", "new_module.py": "A ", "obsolete.txt": "D ",
        })

    def test_unchanged_capture_deduplicates_snapshot_and_context_items(self):
        linked = self._authorize()
        first = capture_local_git_snapshot(self.db, linked["source"]["id"])
        second = capture_local_git_snapshot(self.db, linked["source"]["id"])

        self.assertFalse(first["snapshot"]["deduplicated"])
        self.assertTrue(second["snapshot"]["deduplicated"])
        self.assertEqual(first["snapshot"]["id"], second["snapshot"]["id"])
        self.assertEqual(len(self.db.connected_context_for_project(self.project["id"])), 2)

    def test_context_is_project_scoped_and_source_cannot_be_authorized_for_another_project(self):
        linked = self._authorize()
        capture_local_git_snapshot(self.db, linked["source"]["id"])
        other_project = self._project("Other private project")

        self.assertEqual(self.db.connected_context_for_project(other_project["id"]), [])
        with self.assertRaises(PermissionError):
            self.db.authorize_connected_local_git_repository(linked["source"]["id"], other_project["id"], str(self.repository))

    def test_revoked_source_cannot_capture(self):
        linked = self._authorize()
        self.db.set_connected_source_status(linked["source"]["id"], "revoked")
        with self.assertRaises(PermissionError):
            capture_local_git_snapshot(self.db, linked["source"]["id"])

    def test_sensitive_paths_are_not_persisted_even_when_tracked(self):
        (self.repository / ".env").write_text("not-read-by-adapter\n", encoding="utf-8")
        self._git(self.repository, "add", ".env")
        self._git(self.repository, "-c", "user.name=ACC Test", "-c", "user.email=acc-test@example.invalid", "commit", "-m", "Track synthetic environment file")
        (self.repository / ".env").write_text("still-not-read-by-adapter\n", encoding="utf-8")
        linked = self._authorize()
        captured = capture_local_git_snapshot(self.db, linked["source"]["id"])

        working_tree = captured["snapshot"]["evidence"]["working_tree"]
        self.assertIsNone(working_tree["clean"])
        self.assertEqual(working_tree["change_count"], 0)
        self.assertEqual(working_tree["excluded_change_count"], 0)
        self.assertEqual(working_tree["excluded_tracked_path_count"], 1)
        self.assertEqual(working_tree["changes"], [])
        self.assertNotIn(".env", str(captured))

    @staticmethod
    def _metadata_copy(metadata, **overrides):
        fields = {name: getattr(metadata, name) for name in dir(metadata) if name.startswith("st_")}
        return SimpleNamespace(**{**fields, **overrides})

    def test_metadata_hardlinks_and_unknown_link_counts_are_rejected_before_reads_or_git(self):
        root = self.repository / ".git"
        targets = ["config", "config.worktree", "index", "HEAD", "packed-refs", "refs/heads/main", "objects/info/commit-graph", "objects/aa/synthetic-object"]
        for name in targets:
            target = root / name
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("Synthetic metadata fixture.\n", encoding="utf-8")
            for links in (2, 0, None):
                with self.subTest(name=name, link_count=links):
                    original = Path.lstat
                    def aliased_metadata(path, *args, **kwargs):
                        metadata = original(path, *args, **kwargs)
                        return self._metadata_copy(metadata, st_nlink=links) if path == target else metadata
                    with patch.object(Path, "lstat", aliased_metadata), patch.object(Path, "open", side_effect=AssertionError("Aliased metadata body read")), patch("src.local_git_adapter.subprocess.run") as execution:
                        with self.assertRaisesRegex(LocalGitSnapshotError, "Linked or unverifiable"):
                            self._authorize()
                        execution.assert_not_called()
            # Remove only test-added metadata; preserve the real synthetic index/config/refs.
            if name in {"config.worktree", "packed-refs", "objects/info/commit-graph", "objects/aa/synthetic-object"}:
                target.unlink()
        self.assertEqual(self.db.list_connected_sources(), [])

    def test_metadata_reparse_files_and_directories_are_rejected_without_following(self):
        from src.local_git_adapter import _is_reparse_metadata
        for name in ("index", "refs", "objects", "logs/refs"):
            target = self.repository / ".git" / name
            original = Path.lstat
            with self.subTest(name=name):
                def reparse_metadata(path, *args, **kwargs):
                    metadata = original(path, *args, **kwargs)
                    if path == target:
                        return self._metadata_copy(metadata, st_file_attributes=0x400)
                    return metadata
                with patch.object(Path, "lstat", reparse_metadata), patch("src.local_git_adapter._is_reparse_metadata", side_effect=lambda metadata: bool(getattr(metadata, "st_file_attributes", 0) & 0x400) or _is_reparse_metadata(metadata)), patch.object(Path, "open", side_effect=AssertionError("Linked metadata body read")), patch("src.local_git_adapter.subprocess.run") as execution:
                    with self.assertRaises(LocalGitSnapshotError):
                        self._authorize()
                    execution.assert_not_called()

    def test_open_config_handle_is_revalidated_before_content_is_read(self):
        for override in ({"st_nlink": 2}, {"st_ino": 0}, {"st_ino": 12345}):
            with self.subTest(override=override):
                original = os.fstat
                def unsafe_handle(fd):
                    return self._metadata_copy(original(fd), **override)
                with patch("src.local_git_adapter.os.fstat", side_effect=unsafe_handle), patch("src.local_git_adapter.subprocess.run") as execution:
                    with self.assertRaises(LocalGitSnapshotError):
                        self._authorize()
                    execution.assert_not_called()

    def test_alias_introduced_during_git_command_discards_its_output(self):
        changed = False
        original = Path.lstat
        target = self.repository / ".git" / "index"
        def metadata(path, *args, **kwargs):
            current = original(path, *args, **kwargs)
            return self._metadata_copy(current, st_nlink=2) if path == target and changed else current
        def command(*args, **kwargs):
            nonlocal changed
            changed = True
            return SimpleNamespace(returncode=0, stdout=b"untrusted synthetic output\n")
        with patch.object(Path, "lstat", metadata), patch("src.local_git_adapter.subprocess.run", side_effect=command) as execution:
            with self.assertRaisesRegex(LocalGitSnapshotError, "Linked or unverifiable"):
                _git_bytes(self.repository, "branch", "--show-current")
        execution.assert_called_once()

    def test_metadata_entry_safety_limit_prevents_unbounded_traversal(self):
        with patch("src.local_git_adapter._GIT_METADATA_ENTRY_LIMIT", 0), patch("src.local_git_adapter.subprocess.run") as execution:
            with self.assertRaisesRegex(LocalGitSnapshotError, "safety limit"):
                self._authorize()
        execution.assert_not_called()

    def test_unverifiable_directory_and_cross_filesystem_metadata_are_rejected(self):
        target = self.repository / ".git" / "objects"
        for override in ({"st_ino": 0}, {"st_dev": -1}):
            original = Path.lstat
            with self.subTest(override=override):
                def unsupported_metadata(path, *args, **kwargs):
                    metadata = original(path, *args, **kwargs)
                    return self._metadata_copy(metadata, **override) if path == target else metadata
                with patch.object(Path, "lstat", unsupported_metadata), patch("src.local_git_adapter.subprocess.run") as execution:
                    with self.assertRaises(LocalGitSnapshotError):
                        self._authorize()
                    execution.assert_not_called()

    def test_native_metadata_hardlink_is_rejected_when_filesystem_allows_creation(self):
        private = self.root / "synthetic-private" / "credentials.json"
        private.parent.mkdir()
        private.write_text("Fictional protected metadata; no real credentials.\n", encoding="utf-8")
        alias = self.repository / ".git" / "refs" / "heads" / "hardlink-probe"
        try:
            os.link(private, alias)
        except OSError as error:
            self.skipTest(f"Native hard-link creation unavailable: {type(error).__name__}, errno={error.errno}")
        with patch.object(Path, "open", side_effect=AssertionError("Protected alias opened")), patch("src.local_git_adapter.subprocess.run") as execution:
            with self.assertRaisesRegex(LocalGitSnapshotError, "Linked or unverifiable"):
                self._authorize()
        execution.assert_not_called()
        self.assertEqual(self.db.list_connected_sources(), [])


if __name__ == "__main__":
    unittest.main()
