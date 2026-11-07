"""Disposable original-ACC owners for Sites QA. Never accepts source paths."""
import hashlib
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path


def create_fixture(folder):
    from src.db import Database
    from src.native_brain_dump import install_native_schema, NativeBrainDumpStore
    from src.project_contributions import install_schema
    from src.private_storage import code_hashes
    from src.owner_config import digest
    from src.owner_database import identity, schema_digest
    from src.storage_owners import OwnerRegistry
    from src.project_bridge import BridgePolicy, ProjectBridge
    folder = Path(folder).resolve()
    if any(folder.iterdir()):
        raise ValueError("Synthetic fixture requires a new empty directory.")
    manifest = {"version": 1, "primary_owner": "sample-history", "owners": []}
    for name, role in [("sample-history", "history"), ("sample-native", "native"),
                       ("sample-native-two", "native"), ("sample-writing", "writing")]:
        db = Database(folder / (name + ".sqlite3"))
        permissions = []
        if role == "native":
            with db.connect() as con:
                install_native_schema(con)
                install_schema(con)
            NativeBrainDumpStore(db, owner=name).create_brain_dump_thread(
                {"id": "sample-conversation", "date": "2026-11-02", "title": "Synthetic hosting check"})
            permissions = ["native_write", "writing_write", "reading_write", "project_context_write"]
        elif role == "writing":
            permissions = ["writing_write"]
            from src.posts import WritingStore
            db.create_session({"id": "sample-writing-source", "date": "2026-11-02", "title": "Synthetic writing source",
                "raw_brain_dump": "SYNTHETIC ONLY: a small experiment teaches something.", "networking_input": ""})
            WritingStore(db).create("sample-writing-source", {"format": "builder_journal", "source_kind": "raw_session",
                "source_quote": "SYNTHETIC ONLY: a small experiment teaches something."})
        else:
            db.create_session({"id": "sample-session", "date": "2026-11-02", "title": "Synthetic sample",
                               "raw_brain_dump": "SYNTHETIC ONLY: test an idea with a small experiment.", "networking_input": ""})
        backup = folder / (name + "-backup.sqlite3")
        with closing(sqlite3.connect(db.path)) as source, closing(sqlite3.connect(backup)) as dest:
            source.backup(dest)
        with db.connect() as con:
            schema = schema_digest(con)
        receipt = {"version": 1, "state": "approved-owner-access", "owner": name, "role": role,
                   "source": str(db.path), "source_identity": identity(db.path), "backup": str(backup),
                   "backup_sha256": hashlib.sha256(backup.read_bytes()).hexdigest(), "schema_sha256": schema,
                   "code_hashes": code_hashes(), "permissions": permissions}
        receipt["receipt_sha256"] = digest(receipt)
        receipt_path = folder / (name + "-access.json")
        receipt_path.write_text(json.dumps(receipt), encoding="utf8")
        manifest["owners"].append({"id": name, "label": name.replace("sample-", "Synthetic "), "role": role,
            "source": str(db.path), "receipt": str(receipt_path), "receipt_sha256": receipt["receipt_sha256"]})
    registry = OwnerRegistry.open_approved(manifest)
    owner = registry.owners["sample-native"]
    value = {"version": 1, "owner": owner.id, "manifest_sha256": digest(manifest),
             "project_owner": "sample-history", "project_id": "synthetic-hosting-project",
             "expires_at": (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat(), "max_context_records": 4,
             "sources": [{"id": "synthetic-codex", "kind": "codex_project", "project_id": "synthetic-source",
                          "authorization_revision": 1, "scopes": ["read_reviewed_context", "submit_proposals"]}]}
    bridge = ProjectBridge(owner, BridgePolicy(value, digest(value), digest(manifest), reader=lambda: value))
    packet = {"id": "synthetic-decision", "kind": "decision", "title": "Synthetic priority for hosting QA",
              "text": "SYNTHETIC ONLY: compare two experiment ideas before choosing one.",
              "source_record": {"thread_id": None, "turn_id": None, "item_id": None},
              "reported_at": datetime.now(timezone.utc).isoformat()}
    bridge.call("synthetic-codex", "acc_propose_business_update", packet)
    return registry, bridge


def close_fixture(registry):
    for owner in registry.owners.values():
        pin = getattr(owner.db, "_readonly_pin", None)
        if pin:
            pin.close()
