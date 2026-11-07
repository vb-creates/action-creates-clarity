"""Portable hosted behavior only: new synthetic owners, no production paths."""
import hashlib
import http.client
import json
import os
import queue
import re
import secrets
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent


class HostedBackendTests(unittest.TestCase):
    def setUp(self):
        from tools.hosted_runtime import bootstrap
        self.bootstrap = bootstrap()
        self.bootstrap.__enter__()
        self.addCleanup(self.bootstrap.__exit__, None, None, None)
        base = ROOT / ".tmp" / "hosted-tests"
        base.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=base)
        self.assertTrue(Path(self.temp.name).resolve().is_relative_to(base.resolve()))
        self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name)

    def initialize(self):
        from tools.hosted_storage import initialize, plan
        self.storage = self.folder / "new-empty-storage"
        self.approval = initialize(self.storage, plan(self.storage)["plan_sha256"])
        self.manifest = self.storage / "metadata/owners.json"
        self.bundle = self.storage / "metadata/bundle.json"
        return self.approval

    def registry(self):
        from tools.hosted_storage import verify_bundle
        from tools.hosted_owners import open_hosted_registry
        manifest, bundle = verify_bundle(self.manifest, self.bundle, self.approval["bundle_sha256"])
        result = open_hosted_registry(manifest, bundle["snapshots"])
        self.addCleanup(self.close_registry, result)
        return result

    @staticmethod
    def close_registry(registry):
        for owner in registry.owners.values():
            pin = getattr(owner.db, "_readonly_pin", None)
            if pin:
                pin.close()

    def test_initialization_is_explicit_empty_only_and_bound_to_code(self):
        from tools.hosted_storage import initialize, plan, verify_bundle
        location = self.folder / "refuse-unapproved"
        with self.assertRaises(PermissionError):
            initialize(location, "wrong")
        self.assertFalse(location.exists())
        self.initialize()
        with self.assertRaisesRegex(RuntimeError, "not empty"):
            initialize(self.storage, plan(self.storage)["plan_sha256"])
        with patch("tools.hosted_storage.hosted_code_hashes", return_value={}):
            with self.assertRaises(PermissionError):
                verify_bundle(self.manifest, self.bundle, self.approval["bundle_sha256"])
        for owner in self.registry().owners.values():
            with owner.db.connect(readonly=True) as con:
                self.assertEqual(con.execute("SELECT COUNT(*) FROM conversation_turns").fetchone()[0], 0)
                self.assertEqual(con.execute("SELECT COUNT(*) FROM daily_sessions").fetchone()[0], 0)

    def test_portable_snapshot_uses_original_validator_but_leaves_windows_pin_unchanged(self):
        self.initialize()
        from src import owner_database
        from tools.hosted_owners import SnapshotPin
        original = owner_database._ReadOnlyOwnerPin
        registry = self.registry()
        self.assertIs(owner_database._ReadOnlyOwnerPin, original)
        db = registry.owners["hosted-history"].db
        self.assertIsInstance(db._readonly_pin, SnapshotPin)
        before = {p.name: p.read_bytes() for p in db.path.parent.iterdir()}
        with db.connect(readonly=True) as con:
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            for sql in ["INSERT INTO daily_sessions(id) VALUES('forbidden')", "PRAGMA query_only=OFF", "ATTACH ':memory:' AS other"]:
                with self.assertRaises(sqlite3.DatabaseError):
                    con.execute(sql)
        self.assertEqual({p.name: p.read_bytes() for p in db.path.parent.iterdir()}, before)

    def test_snapshot_refuses_pending_wal_and_content_change_even_with_restored_mtime(self):
        self.initialize()
        from tools.hosted_owners import SnapshotPin
        source = self.storage / "history/hosted-history.sqlite3"
        checksum = hashlib.sha256(source.read_bytes()).hexdigest()
        wal = Path(str(source) + "-wal")
        wal.write_bytes(b"pending synthetic WAL")
        with self.assertRaisesRegex(RuntimeError, "Pending"):
            SnapshotPin(source, checksum)
        wal.unlink()
        pin = SnapshotPin(source, checksum)
        stat = source.stat()
        data = source.read_bytes()
        source.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        os.utime(source, ns=(stat.st_atime_ns, stat.st_mtime_ns))
        with self.assertRaisesRegex(RuntimeError, "content changed"):
            pin.check()
        pin.close()

    def test_failed_snapshot_startup_restores_windows_dependency_and_receipt_guards(self):
        self.initialize()
        from src import owner_database
        from tools.hosted_owners import snapshot_database
        spec = json.loads(self.manifest.read_text())["owners"][0]
        original = owner_database._ReadOnlyOwnerPin
        with self.assertRaises(RuntimeError):
            snapshot_database(spec, "0" * 64)
        self.assertIs(owner_database._ReadOnlyOwnerPin, original)
        # The portable path still refuses altered receipt identity/permissions.
        altered = {**spec, "receipt_sha256": "0" * 64}
        with self.assertRaisesRegex(RuntimeError, "receipt or approved code"):
            snapshot_database(altered, hashlib.sha256(Path(spec["source"]).read_bytes()).hexdigest())

    def test_persistent_writable_owner_and_portable_history_reopen_in_offline_runtime(self):
        self.initialize()
        from tools.private_owners_runtime import offline_runtime
        manifest = json.loads(self.manifest.read_text())
        paths = [spec["source"] for spec in manifest["owners"]]
        backups = [json.loads(Path(s["receipt"]).read_text())["backup"] for s in manifest["owners"]]
        with offline_runtime(paths, backups=backups):
            registry = self.registry()
            native = registry.owners["hosted-native"].native
            native.create_brain_dump_thread({"id": "persistent-synthetic", "date": "2026-11-02", "title": "Synthetic durability check"})
            with registry.owners["hosted-history"].db.connect(readonly=True) as con:
                self.assertEqual(con.execute("SELECT COUNT(*) FROM daily_sessions").fetchone()[0], 0)
            self.close_registry(registry)
            reopened = self.registry()
            self.assertEqual(reopened.owners["hosted-native"].native.get_brain_dump_thread("persistent-synthetic")["id"], "persistent-synthetic")
            with self.assertRaises(KeyError):
                reopened.owners["hosted-native-two"].native.get_brain_dump_thread("persistent-synthetic")

    def test_verified_backups_retain_saved_records_and_never_restore_over_live_owners(self):
        self.initialize()
        from tools.hosted_backup import create_backup, verify_backup
        registry = self.registry()
        registry.owners["hosted-native"].native.create_brain_dump_thread(
            {"id": "synthetic-backed-up", "date": "2026-11-02", "title": "Synthetic backup"})
        self.close_registry(registry)
        output = self.folder / "new-backup"
        report = create_backup(self.manifest, self.bundle, self.approval["bundle_sha256"], output)
        self.assertEqual(verify_backup(output)["status"], "verified")
        with closing(sqlite3.connect(output / report["owners"]["hosted-native"]["file"])) as con:
            self.assertEqual(con.execute("SELECT id FROM conversation_sessions").fetchone()[0], "synthetic-backed-up")
        with self.assertRaises(ValueError):
            create_backup(self.manifest, self.bundle, self.approval["bundle_sha256"], output)
        member = output / report["owners"]["hosted-native"]["file"]
        member.write_bytes(member.read_bytes() + b"changed")
        with self.assertRaisesRegex(RuntimeError, "content changed"):
            verify_backup(output)

    def test_secret_files_and_config_fail_closed(self):
        from tools.hosted_runtime import service_config
        secret = self.folder / "secret"
        token = secrets.token_urlsafe(48)
        secret.write_text(token)
        common = {"ACC_OWNER_ID": "synthetic-site-user", "ACC_SITE_ORIGIN": "https://acc.example"}
        self.assertEqual(service_config({**common, "ACC_BACKEND_TOKEN_FILE": str(secret)})["token"], token)
        for config in [{}, {"ACC_BACKEND_TOKEN": "weak"}, {"ACC_BACKEND_TOKEN": token, "ACC_BACKEND_TOKEN_FILE": str(secret)}]:
            with self.assertRaises(ValueError):
                service_config({**common, **config})

    def test_snapshot_limit_refuses_oversized_source_before_loading_it(self):
        self.initialize()
        from tools.hosted_owners import SnapshotPin
        source = self.storage / "history/hosted-history.sqlite3"
        with patch("tools.hosted_owners.MAX_SNAPSHOT_BYTES", 1):
            with self.assertRaisesRegex(RuntimeError, "memory limit"):
                SnapshotPin(source, hashlib.sha256(source.read_bytes()).hexdigest())

    def test_single_instance_lock_rejects_a_second_backend_process(self):
        self.initialize()
        first, _ = self.start_service()
        env = {**os.environ, "ACC_BACKEND_TOKEN": self.token, "ACC_SITE_ORIGIN": "https://acc-preview.example", "ACC_OWNER_ID": "synthetic-sites-owner"}
        env.pop("ACC_BACKEND_TOKEN_FILE", None)
        command = [sys.executable, "-m", "tools.serve_sites_backend", "--manifest", str(self.manifest),
            "--approve-manifest", self.approval["manifest_sha256"], "--hosted-bundle", str(self.bundle),
            "--approve-bundle", self.approval["bundle_sha256"], "--port", "0"]
        second = subprocess.run(command, cwd=ROOT, env=env, text=True, capture_output=True, timeout=15)
        self.assertNotEqual(second.returncode, 0)
        self.assertIn("Another ACC backend process", second.stderr)
        self.assertNotIn(self.token, second.stderr)
        self.stop_service(first)

    def start_service(self):
        token = getattr(self, "token", None) or secrets.token_urlsafe(48)
        self.token = token
        arguments = [sys.executable, "-m", "tools.serve_sites_backend", "--manifest", str(self.manifest),
            "--approve-manifest", self.approval["manifest_sha256"], "--hosted-bundle", str(self.bundle),
            "--approve-bundle", self.approval["bundle_sha256"], "--port", "0"]
        env = {**os.environ, "ACC_BACKEND_TOKEN": token, "ACC_SITE_ORIGIN": "https://acc-preview.example", "ACC_OWNER_ID": "synthetic-sites-owner"}
        env.pop("ACC_BACKEND_TOKEN_FILE", None)
        process = subprocess.Popen(arguments, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        self.addCleanup(self.stop_service, process)
        messages = queue.Queue()
        threading.Thread(target=lambda: messages.put(process.stdout.readline()), daemon=True).start()
        line = messages.get(timeout=20)
        if not line:
            self.fail("Hosted startup failed: " + process.stderr.read())
        match = re.search(r"127\.0\.0\.1:(\d+)", line)
        self.assertIsNotNone(match, line)
        return process, int(match[1])

    @staticmethod
    def stop_service(process):
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=15)
        process.stdout.close(); process.stderr.close()

    def gateway_request(self, port, path, method="GET", data=None):
        from src.owner_config import digest
        packet = {"backend": f"http://127.0.0.1:{port}", "token": self.token, "path": path, "method": method, "data": data,
            "headers": {"Origin": "https://acc-preview.example", "Content-Type": "application/json",
                "X-ACC-Storage-Owner": "hosted-native", "X-ACC-Ownership-Manifest": digest(json.loads(self.manifest.read_text()))}}
        output = subprocess.run(["node", str(ROOT / "tests/sites_gateway_client.mjs")], input=json.dumps(packet) + "\n",
            text=True, capture_output=True, check=True, timeout=20)
        return json.loads(output.stdout)

    def test_real_portable_service_readiness_and_restart_persistence_through_gateway(self):
        self.initialize()
        process, port = self.start_service()
        health = self.gateway_request(port, "/api/hosting-health")
        self.assertEqual(health["status"], 200, health)
        self.assertEqual(health["body"]["status"], "ready")
        created = self.gateway_request(port, "/api/brain-dump/threads", "POST", {
            "id": "restart-check", "date": "2026-11-02", "title": "Synthetic process restart"})
        self.assertEqual(created["status"], 201, created)
        raw_words = "SYNTHETIC ONLY: this exact message must survive a backend restart."
        turn = self.gateway_request(port, "/api/brain-dump/threads/restart-check/turns", "POST",
                                    {"text": raw_words, "input_method": "text"})
        self.assertEqual(turn["status"], 200, turn)
        connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
        connection.request("GET", "/api/hosting-health")
        response = connection.getresponse()
        self.assertEqual(response.status, 403)
        response.read(); connection.close()
        self.stop_service(process)
        process, port = self.start_service()
        reopened = self.gateway_request(port, "/api/brain-dump/threads/restart-check")
        self.assertEqual(reopened["status"], 200, reopened)
        self.assertEqual(reopened["body"]["id"], "restart-check")
        self.assertIn(raw_words, json.dumps(reopened["body"]))
        self.stop_service(process)


if __name__ == "__main__":
    unittest.main()
